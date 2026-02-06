import { CONTRACT_CLASS_LOG_SIZE_IN_FIELDS } from '@aztec/constants';
import { BlockNumber } from '@aztec/foundation/branded-types';
import { Fr } from '@aztec/foundation/curves/bn254';
import { Timer } from '@aztec/foundation/timer';
import { ProtocolContractAddress } from '@aztec/protocol-contracts';
import { AztecAddress } from '@aztec/stdlib/aztec-address';
import type { ContractDataSource } from '@aztec/stdlib/contract';
import { GasFees } from '@aztec/stdlib/gas';
import { LogHash } from '@aztec/stdlib/kernel';
import { ContractClassLogFields } from '@aztec/stdlib/logs';
import { makeSelector, mockTx, mockTxForRollup } from '@aztec/stdlib/testing';
import type { PublicStateSource } from '@aztec/stdlib/trees';
import type { Tx } from '@aztec/stdlib/tx';

import { jest } from '@jest/globals';
import { type MockProxy, mock, mockFn } from 'jest-mock-extended';
import fs from 'node:fs/promises';
import path from 'node:path';
import { type RecordableHistogram, createHistogram } from 'node:perf_hooks';

import { type ArchiveSource, BlockHeaderTxValidator } from './block_header_validator.js';
import { DataTxValidator } from './data_validator.js';
import { DoubleSpendTxValidator, type NullifierSource } from './double_spend_validator.js';
import { GasTxValidator } from './gas_validator.js';
import { MetadataTxValidator } from './metadata_validator.js';
import { PhasesTxValidator } from './phases_validator.js';
import { SizeTxValidator } from './size_validator.js';
import { patchNonRevertibleFn } from './test_utils.js';
import { TimestampTxValidator } from './timestamp_validator.js';
import { TxPermittedValidator } from './tx_permitted_validator.js';

jest.setTimeout(120_000);

const RUNS = 50;

type BenchEntry = {
  name: string;
  histogram: RecordableHistogram;
  unit: 'ms' | 'us';
};

describe('TxValidator: Benchmarks', () => {
  const entries: BenchEntry[] = [];

  // Pre-built txs and validators
  let privateTx: Tx;
  let publicTx: Tx;
  let ccLogTx: Tx;
  let metadataTx: Tx;
  let timestampTx: Tx;
  let permittedTx: Tx;
  let sizeTx: Tx;
  let doubleSpendTx: Tx;
  let gasTx: Tx;
  let phasesPrivateTx: Tx;
  let phasesPublicTx: Tx;
  let blockHeaderTx: Tx;

  let dataValidator: DataTxValidator;
  let metadataValidator: MetadataTxValidator<Tx>;
  let timestampValidator: TimestampTxValidator<Tx>;
  let permittedValidator: TxPermittedValidator;
  let sizeValidator: SizeTxValidator;
  let doubleSpendValidator: DoubleSpendTxValidator<Tx>;
  let gasValidator: GasTxValidator;
  let phasesValidator: PhasesTxValidator;
  let blockHeaderValidator: BlockHeaderTxValidator<Tx>;

  // Deterministic CC log fields for the poseidon2 microbenchmark
  let ccLogFields: ContractClassLogFields;

  function makeEntry(name: string, unit: 'ms' | 'us'): BenchEntry {
    const entry: BenchEntry = { name, histogram: createHistogram(), unit };
    entries.push(entry);
    return entry;
  }

  beforeAll(async () => {
    // --- Build all mock txs ---

    // DataTxValidator: private tx (no public calls, no CC logs)
    privateTx = await mockTxForRollup(1);

    // DataTxValidator: public tx
    publicTx = await mockTx(2, {
      numberOfNonRevertiblePublicCallRequests: 2,
      numberOfRevertiblePublicCallRequests: 2,
      hasPublicTeardownCallRequest: true,
    });

    // DataTxValidator: tx with CC log
    ccLogTx = await mockTx(3, {
      numberOfNonRevertiblePublicCallRequests: 2,
      numberOfRevertiblePublicCallRequests: 2,
      hasPublicTeardownCallRequest: true,
    });
    ccLogFields = ContractClassLogFields.random();
    const logHash = await ccLogFields.hash();
    const scopedLogHash = LogHash.from({ value: logHash, length: CONTRACT_CLASS_LOG_SIZE_IN_FIELDS }).scope(
      AztecAddress.fromNumber(1),
    );
    ccLogTx.contractClassLogFields.push(ccLogFields);
    ccLogTx.data.forPublic!.nonRevertibleAccumulatedData.contractClassLogsHashes[0] = scopedLogHash;
    await ccLogTx.recomputeHash();

    // MetadataTxValidator
    const chainId = new Fr(1);
    const rollupVersion = new Fr(1);
    const vkTreeRoot = new Fr(100);
    const protocolContractsHash = new Fr(200);
    metadataTx = await mockTx(4, { chainId, version: rollupVersion, vkTreeRoot, protocolContractsHash });
    metadataValidator = new MetadataTxValidator({
      l1ChainId: chainId,
      rollupVersion,
      vkTreeRoot,
      protocolContractsHash,
    });

    // TimestampTxValidator
    timestampTx = await mockTx(5);
    timestampTx.data.includeByTimestamp = BigInt(Math.floor(Date.now() / 1000)) + 3600n;
    timestampValidator = new TimestampTxValidator({
      timestamp: BigInt(Math.floor(Date.now() / 1000)),
      blockNumber: BlockNumber(3),
    });

    // TxPermittedValidator
    permittedTx = await mockTx(6);
    permittedValidator = new TxPermittedValidator(true);

    // SizeTxValidator
    sizeTx = await mockTx(7);
    sizeValidator = new SizeTxValidator();

    // DoubleSpendTxValidator
    doubleSpendTx = await mockTx(8);
    const nullifierSource: NullifierSource = {
      nullifiersExist: (n: Buffer[]) => Promise.resolve(n.map(() => false)),
    };
    doubleSpendValidator = new DoubleSpendTxValidator(nullifierSource);

    // GasTxValidator
    gasTx = await mockTx(9);
    const publicStateSource: PublicStateSource = {
      storageRead: (_contract: AztecAddress, _slot: Fr) => Promise.resolve(new Fr(10n ** 18n)),
    };
    gasValidator = new GasTxValidator(publicStateSource, ProtocolContractAddress.FeeJuice, new GasFees(10, 10));

    // PhasesTxValidator - private tx (early return)
    phasesPrivateTx = await mockTxForRollup(10);

    // PhasesTxValidator - public tx with allowed setup
    const allowedAddress = AztecAddress.fromNumber(999);
    const allowedSelector = makeSelector(1);
    phasesPublicTx = await mockTx(11, { numberOfNonRevertiblePublicCallRequests: 1 });
    await patchNonRevertibleFn(phasesPublicTx, 0, { address: allowedAddress, selector: allowedSelector });
    await phasesPublicTx.recomputeHash();

    const contractDataSource: MockProxy<ContractDataSource> = mock<ContractDataSource>({
      getContract: mockFn().mockResolvedValue({
        currentContractClassId: Fr.random(),
        originalContractClassId: Fr.random(),
      }),
    });
    phasesValidator = new PhasesTxValidator(
      contractDataSource,
      [{ address: allowedAddress, selector: allowedSelector }],
      BigInt(Math.floor(Date.now() / 1000)),
    );

    // BlockHeaderTxValidator
    blockHeaderTx = await mockTx(12);
    const archiveSource: ArchiveSource = {
      getArchiveIndices: () => Promise.resolve([1n]),
    };
    blockHeaderValidator = new BlockHeaderTxValidator(archiveSource);

    // DataTxValidator (stateless, single instance)
    dataValidator = new DataTxValidator();

    // --- Warmup: run each validator once to warm WASM/JIT ---
    await ccLogFields.hash();
    await dataValidator.validateTx(privateTx);
    await dataValidator.validateTx(publicTx);
    await dataValidator.validateTx(ccLogTx);
    await metadataValidator.validateTx(metadataTx);
    await timestampValidator.validateTx(timestampTx);
    await permittedValidator.validateTx(permittedTx);
    await sizeValidator.validateTx(sizeTx);
    await doubleSpendValidator.validateTx(doubleSpendTx);
    await gasValidator.validateTx(gasTx);
    await phasesValidator.validateTx(phasesPrivateTx);
    await phasesValidator.validateTx(phasesPublicTx);
    await blockHeaderValidator.validateTx(blockHeaderTx);
  });

  afterAll(async () => {
    if (process.env.BENCH_OUTPUT) {
      const data: any[] = [];
      for (const { name, histogram, unit } of entries) {
        data.push({ name: `TxValidator/${name}/avg`, value: histogram.mean, unit });
        data.push({ name: `TxValidator/${name}/p50`, value: histogram.percentile(50), unit });
        data.push({ name: `TxValidator/${name}/p95`, value: histogram.percentile(95), unit });
      }

      await fs.mkdir(path.dirname(process.env.BENCH_OUTPUT), { recursive: true });
      await fs.writeFile(process.env.BENCH_OUTPUT, JSON.stringify(data, null, 2));
    } else if (process.env.BENCH_OUTPUT_MD) {
      await fs.mkdir(path.dirname(process.env.BENCH_OUTPUT_MD), { recursive: true });
      await using f = await fs.open(process.env.BENCH_OUTPUT_MD!, 'w');
      await f.write('|Validator|UNIT|MIN|AVG|P50|P95|MAX|\n');
      await f.write('|---------|----|---|---|---|---|---|\n');
      for (const { name, histogram, unit } of entries) {
        await f.write(
          `|${name}|${unit}|${histogram.min}|${histogram.mean}|${histogram.percentile(50)}|${histogram.percentile(95)}|${histogram.max}|\n`,
        );
      }
    }
  });

  it('poseidon2Hash of CONTRACT_CLASS_LOG_SIZE_IN_FIELDS fields', async () => {
    const entry = makeEntry('poseidon2Hash-3023-fields', 'ms');
    for (let i = 0; i < RUNS; i++) {
      const timer = new Timer();
      await ccLogFields.hash();
      entry.histogram.record(Math.max(1, Math.ceil(timer.ms())));
    }
  });

  it('DataTxValidator - private tx', async () => {
    const entry = makeEntry('DataTxValidator-private/validateTx', 'ms');
    for (let i = 0; i < RUNS; i++) {
      const timer = new Timer();
      await dataValidator.validateTx(privateTx);
      entry.histogram.record(Math.max(1, Math.ceil(timer.ms())));
    }
  });

  it('DataTxValidator - public tx', async () => {
    const entry = makeEntry('DataTxValidator-public/validateTx', 'ms');
    for (let i = 0; i < RUNS; i++) {
      const timer = new Timer();
      await dataValidator.validateTx(publicTx);
      entry.histogram.record(Math.max(1, Math.ceil(timer.ms())));
    }
  });

  it('DataTxValidator - tx with contract class log', async () => {
    const entry = makeEntry('DataTxValidator-cc-log/validateTx', 'ms');
    for (let i = 0; i < RUNS; i++) {
      const timer = new Timer();
      await dataValidator.validateTx(ccLogTx);
      entry.histogram.record(Math.max(1, Math.ceil(timer.ms())));
    }
  });

  it('MetadataTxValidator', async () => {
    const entry = makeEntry('MetadataTxValidator/validateTx', 'us');
    for (let i = 0; i < RUNS; i++) {
      const timer = new Timer();
      await metadataValidator.validateTx(metadataTx);
      entry.histogram.record(Math.max(1, Math.ceil(timer.us())));
    }
  });

  it('TimestampTxValidator', async () => {
    const entry = makeEntry('TimestampTxValidator/validateTx', 'us');
    for (let i = 0; i < RUNS; i++) {
      const timer = new Timer();
      await timestampValidator.validateTx(timestampTx);
      entry.histogram.record(Math.max(1, Math.ceil(timer.us())));
    }
  });

  it('TxPermittedValidator', async () => {
    const entry = makeEntry('TxPermittedValidator/validateTx', 'us');
    for (let i = 0; i < RUNS; i++) {
      const timer = new Timer();
      await permittedValidator.validateTx(permittedTx);
      entry.histogram.record(Math.max(1, Math.ceil(timer.us())));
    }
  });

  it('SizeTxValidator', async () => {
    const entry = makeEntry('SizeTxValidator/validateTx', 'us');
    for (let i = 0; i < RUNS; i++) {
      const timer = new Timer();
      await sizeValidator.validateTx(sizeTx);
      entry.histogram.record(Math.max(1, Math.ceil(timer.us())));
    }
  });

  it('DoubleSpendTxValidator', async () => {
    const entry = makeEntry('DoubleSpendTxValidator/validateTx', 'us');
    for (let i = 0; i < RUNS; i++) {
      const timer = new Timer();
      await doubleSpendValidator.validateTx(doubleSpendTx);
      entry.histogram.record(Math.max(1, Math.ceil(timer.us())));
    }
  });

  it('GasTxValidator', async () => {
    const entry = makeEntry('GasTxValidator/validateTx', 'ms');
    for (let i = 0; i < RUNS; i++) {
      const timer = new Timer();
      await gasValidator.validateTx(gasTx);
      entry.histogram.record(Math.max(1, Math.ceil(timer.ms())));
    }
  });

  it('PhasesTxValidator - private tx (early return)', async () => {
    const entry = makeEntry('PhasesTxValidator-private/validateTx', 'us');
    for (let i = 0; i < RUNS; i++) {
      const timer = new Timer();
      await phasesValidator.validateTx(phasesPrivateTx);
      entry.histogram.record(Math.max(1, Math.ceil(timer.us())));
    }
  });

  it('PhasesTxValidator - public tx with allowed setup', async () => {
    const entry = makeEntry('PhasesTxValidator-public/validateTx', 'us');
    for (let i = 0; i < RUNS; i++) {
      const timer = new Timer();
      await phasesValidator.validateTx(phasesPublicTx);
      entry.histogram.record(Math.max(1, Math.ceil(timer.us())));
    }
  });

  it('BlockHeaderTxValidator', async () => {
    const entry = makeEntry('BlockHeaderTxValidator/validateTx', 'us');
    for (let i = 0; i < RUNS; i++) {
      const timer = new Timer();
      await blockHeaderValidator.validateTx(blockHeaderTx);
      entry.histogram.record(Math.max(1, Math.ceil(timer.us())));
    }
  });
});
