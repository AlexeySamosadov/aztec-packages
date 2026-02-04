import { MAX_PACKED_PUBLIC_BYTECODE_SIZE_IN_FIELDS } from '@aztec/constants';
import { Fr } from '@aztec/foundation/curves/bn254';
import {
  AvmStorageProofTestContract,
  AvmStorageProofTestContractArtifact,
} from '@aztec/noir-test-contracts.js/AvmStorageProofTest';
import { AztecAddress } from '@aztec/stdlib/aztec-address';
import type { ContractInstanceWithAddress } from '@aztec/stdlib/contract';
import { NativeWorldStateService } from '@aztec/world-state';

import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

import { AvmSimulationTester } from '../fixtures/avm_simulation_tester.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

describe('AVM simulator apps tests: StorageProof', () => {
  const deployer = AztecAddress.fromNumber(42);
  const sender = AztecAddress.fromNumber(4200);
  let storageProver: ContractInstanceWithAddress;
  let worldStateService: NativeWorldStateService;
  let simTester: AvmSimulationTester;

  beforeEach(async () => {
    worldStateService = await NativeWorldStateService.tmp();
    simTester = await AvmSimulationTester.create(worldStateService);
    storageProver = await simTester.registerAndDeployContract(
      [],
      /*deployer=*/ deployer,
      AvmStorageProofTestContractArtifact,
    );
  });

  afterEach(async () => {
    await worldStateService.close();
  });

  it('Should verify a storage proof', async () => {
    const storageProofJson = JSON.parse(readFileSync(join(__dirname, '../fixtures/storage_proof.json'), 'utf8'));

    const bytecode = AvmStorageProofTestContract.artifactForPublic.functions.find(
      f => f.name === 'balance_proof',
    )!.bytecode!;
    expect(bytecode.length).toBeLessThan(MAX_PACKED_PUBLIC_BYTECODE_SIZE_IN_FIELDS * 31);

    const results = await simTester.simulateCall(sender, /*address=*/ storageProver.address, 'balance_proof', [
      storageProofJson.nodes,
      storageProofJson.node_length,
      storageProofJson.account,
      storageProofJson.root,
    ]);
    expect(results.reverted).toBe(false);
    expect(results.output.readAll()).toEqual([
      Fr.fromString('0x000000000000000000000000000000000000000000000001bdb19f0b378ab40a'),
    ]);
  });
});
