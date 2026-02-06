import type { Account } from '@aztec/aztec.js/account';
import type { AztecNode } from '@aztec/aztec.js/node';
import type { Aliased, PrivateEvent } from '@aztec/aztec.js/wallet';
import { BlockNumber } from '@aztec/foundation/branded-types';
import { Fr } from '@aztec/foundation/curves/bn254';
import { TokenContract, type Transfer } from '@aztec/noir-contracts.js/Token';
import { PXE, type PackedPrivateEvent } from '@aztec/pxe/server';
import { FunctionCall, FunctionSelector, FunctionType } from '@aztec/stdlib/abi';
import { AztecAddress } from '@aztec/stdlib/aztec-address';
import { BlockHash } from '@aztec/stdlib/block';
import { Gas } from '@aztec/stdlib/gas';
import { PrivateKernelTailCircuitPublicInputs } from '@aztec/stdlib/kernel';
import {
  ExecutionPayload,
  GlobalVariables,
  NestedProcessReturnValues,
  PrivateExecutionResult,
  type SimulationStats,
  TxEffect,
  TxHash,
  TxSimulationResult,
} from '@aztec/stdlib/tx';

import { type MockProxy, mock } from 'jest-mock-extended';

import { BaseWallet } from './base_wallet.js';
import { buildMergedSimulationResult, extractOptimizablePublicStaticCalls } from './utils.js';

/**
 * Just a construct to test BaseWallet
 */
class BasicWallet extends BaseWallet {
  constructor(pxe: PXE, node: AztecNode) {
    super(pxe, node);
  }

  protected override getAccountFromAddress(_address: AztecAddress): Promise<Account> {
    throw new Error('Method not implemented.');
  }
  override getAccounts(): Promise<Aliased<AztecAddress>[]> {
    throw new Error('Method not implemented.');
  }
}

// eslint-disable-next-line jsdoc/require-jsdoc
async function makeFunctionCall(type: FunctionType, isStatic: boolean, name: string = 'testFn'): Promise<FunctionCall> {
  return new FunctionCall(
    name,
    await AztecAddress.random(),
    FunctionSelector.random(),
    type,
    false,
    isStatic,
    [Fr.random()],
    [{ kind: 'field' as const }],
  );
}

// eslint-disable-next-line jsdoc/require-jsdoc
function makeSimulationStats(): SimulationStats {
  return {
    timings: {
      sync: 10,
      publicSimulation: 20,
      perFunction: [],
      unaccounted: 5,
      total: 35,
    },
    nodeRPCCalls: {
      perMethod: {},
      roundTrips: {
        roundTrips: 1,
        totalBlockingTime: 10,
        roundTripDurations: [10],
        roundTripMethods: [['simulatePublicCalls']],
      },
    },
  };
}

// eslint-disable-next-line jsdoc/require-jsdoc
function makeTxSimulationResult(
  publicReturnValues: NestedProcessReturnValues[],
  withStats: boolean = false,
): TxSimulationResult {
  const publicOutput = {
    revertReason: undefined,
    globalVariables: GlobalVariables.empty(),
    txEffect: TxEffect.empty(),
    publicReturnValues,
    gasUsed: {
      totalGas: Gas.empty(),
      teardownGas: Gas.empty(),
      publicGas: Gas.empty(),
      billedGas: Gas.empty(),
    },
  };
  return new TxSimulationResult(
    mock<PrivateExecutionResult>(),
    mock<PrivateKernelTailCircuitPublicInputs>(),
    publicOutput,
    withStats ? makeSimulationStats() : undefined,
  );
}

describe('extractOptimizablePublicStaticCalls', () => {
  it('correctly splits mixed payloads preserving counter order', async () => {
    const privateCall = await makeFunctionCall(FunctionType.PRIVATE, false, 'transfer');
    const publicStaticCall = await makeFunctionCall(FunctionType.PUBLIC, true, 'balanceOf');
    const publicMutatingCall = await makeFunctionCall(FunctionType.PUBLIC, false, 'swap');
    const utilityCall = await makeFunctionCall(FunctionType.UTILITY, true, 'compute');
    const publicStaticCall2 = await makeFunctionCall(FunctionType.PUBLIC, true, 'totalSupply');

    const payload = new ExecutionPayload(
      [privateCall, publicStaticCall, publicMutatingCall, utilityCall, publicStaticCall2],
      [],
      [],
    );

    const { publicStaticCalls, otherCalls } = extractOptimizablePublicStaticCalls(payload);

    // Only publicStaticCall (before the mutating public call) is optimizable.
    // publicStaticCall2 comes after publicMutatingCall so it goes to otherCalls.
    expect(publicStaticCalls).toHaveLength(1);
    expect(publicStaticCalls[0].call.name).toBe('balanceOf');
    expect(publicStaticCalls[0].counter).toBe(1);

    expect(otherCalls).toHaveLength(4);
    expect(otherCalls[0].call.name).toBe('transfer');
    expect(otherCalls[0].counter).toBe(0);
    expect(otherCalls[1].call.name).toBe('swap');
    expect(otherCalls[1].counter).toBe(2);
    expect(otherCalls[2].call.name).toBe('compute');
    expect(otherCalls[2].counter).toBe(3);
    expect(otherCalls[3].call.name).toBe('totalSupply');
    expect(otherCalls[3].counter).toBe(4);
  });

  it('handles empty payload', () => {
    const payload = new ExecutionPayload([], [], []);
    const { publicStaticCalls, otherCalls } = extractOptimizablePublicStaticCalls(payload);
    expect(publicStaticCalls).toHaveLength(0);
    expect(otherCalls).toHaveLength(0);
  });
});

describe('buildMergedSimulationResult', () => {
  it('uses first optimized result as base when no normal result', () => {
    const rv0 = new NestedProcessReturnValues([Fr.random()]);
    const rv1 = new NestedProcessReturnValues([Fr.random()]);

    const optimized = makeTxSimulationResult([rv0, rv1]);
    const result = buildMergedSimulationResult(null, [], [optimized], [0, 1]);

    expect(result.publicOutput?.publicReturnValues[0]).toBe(rv0);
    expect(result.publicOutput?.publicReturnValues[1]).toBe(rv1);
    expect(result.stats).toBeUndefined();
  });

  it('uses normal result as base when no optimized results', () => {
    const rv0 = new NestedProcessReturnValues([Fr.random()]);
    const rv1 = new NestedProcessReturnValues([Fr.random()]);

    const normal = makeTxSimulationResult([rv0, rv1], true);
    const result = buildMergedSimulationResult(normal, [0, 1], [], []);

    expect(result.publicOutput?.publicReturnValues[0]).toBe(rv0);
    expect(result.publicOutput?.publicReturnValues[1]).toBe(rv1);
    expect(result.stats).toBeDefined();
  });

  it('interleaves return values in correct order for mixed payloads', () => {
    // Original call order: [private(0), publicStatic(1), public(2), publicStatic(3), private(4)]
    // otherCalls counters: [0, 2, 4]
    // publicStaticCalls counters: [1, 3]

    const normalRv0 = new NestedProcessReturnValues([new Fr(100)]); // counter 0
    const normalRv2 = new NestedProcessReturnValues([new Fr(200)]); // counter 2
    const normalRv4 = new NestedProcessReturnValues([new Fr(300)]); // counter 4

    const optimizedRv1 = new NestedProcessReturnValues([new Fr(400)]); // counter 1
    const optimizedRv3 = new NestedProcessReturnValues([new Fr(500)]); // counter 3

    const normalResult = makeTxSimulationResult([normalRv0, normalRv2, normalRv4], true);
    const optimizedResult = makeTxSimulationResult([optimizedRv1, optimizedRv3]);

    const result = buildMergedSimulationResult(normalResult, [0, 2, 4], [optimizedResult], [1, 3]);

    const rv = result.publicOutput!.publicReturnValues;
    expect(rv[0]).toBe(normalRv0);
    expect(rv[1]).toBe(optimizedRv1);
    expect(rv[2]).toBe(normalRv2);
    expect(rv[3]).toBe(optimizedRv3);
    expect(rv[4]).toBe(normalRv4);
  });

  it('takes stats only from normal result', () => {
    const normalResult = makeTxSimulationResult([new NestedProcessReturnValues([Fr.random()])], true);
    const optimizedResult = makeTxSimulationResult([new NestedProcessReturnValues([Fr.random()])]);

    const result = buildMergedSimulationResult(normalResult, [0], [optimizedResult], [1]);
    expect(result.stats).toBeDefined();
    expect(result.stats?.timings.total).toBe(35);
  });
});

describe('BaseWallet', () => {
  let pxe: MockProxy<PXE>;
  let node: MockProxy<AztecNode>;

  // eslint-disable-next-line jsdoc/require-jsdoc
  async function makeTransferEvent(amount: number): Promise<Transfer> {
    return {
      from: await AztecAddress.random(),
      to: await AztecAddress.random(),
      amount: BigInt(amount),
    };
  }

  // eslint-disable-next-line jsdoc/require-jsdoc
  function encodeTransfer(transfer: Transfer): Fr[] {
    return [
      (transfer.from as AztecAddress).toField(),
      (transfer.to as AztecAddress).toField(),
      new Fr(transfer.amount),
    ];
  }

  // eslint-disable-next-line jsdoc/require-jsdoc
  function privateEventFor(serial: Fr[]): PackedPrivateEvent {
    return {
      packedEvent: serial,
      l2BlockHash: BlockHash.random(),
      l2BlockNumber: BlockNumber(42),
      txHash: TxHash.random(),
      eventSelector: TokenContract.events.Transfer.eventSelector,
    };
  }

  it('decodes private events', async () => {
    pxe = mock<PXE>();
    node = mock<AztecNode>();

    const transfer1: Transfer = await makeTransferEvent(120);
    const transfer2: Transfer = await makeTransferEvent(235);

    const transfer1Serialized: Fr[] = encodeTransfer(transfer1);
    const transfer2Serialized: Fr[] = encodeTransfer(transfer2);

    const packedPrivateEventTransfer1: PackedPrivateEvent = privateEventFor(transfer1Serialized);
    const packedPrivateEventTransfer2: PackedPrivateEvent = privateEventFor(transfer2Serialized);

    const privateEventTransfer1: PrivateEvent<Transfer> = {
      event: transfer1,
      metadata: {
        l2BlockNumber: packedPrivateEventTransfer1.l2BlockNumber,
        l2BlockHash: packedPrivateEventTransfer1.l2BlockHash,
        txHash: packedPrivateEventTransfer1.txHash,
      },
    };

    const privateEventTransfer2: PrivateEvent<Transfer> = {
      event: transfer2,
      metadata: {
        l2BlockNumber: packedPrivateEventTransfer2.l2BlockNumber,
        l2BlockHash: packedPrivateEventTransfer2.l2BlockHash,
        txHash: packedPrivateEventTransfer2.txHash,
      },
    };

    pxe.getPrivateEvents.mockResolvedValue([packedPrivateEventTransfer1, packedPrivateEventTransfer2]);

    const basicWallet = new BasicWallet(pxe, node);

    const events = await basicWallet.getPrivateEvents<Transfer>(TokenContract.events.Transfer, {
      contractAddress: await AztecAddress.random(),
      fromBlock: BlockNumber(42),
      toBlock: BlockNumber(43),
      scopes: [await AztecAddress.random()],
    });

    expect(events).toEqual([privateEventTransfer1, privateEventTransfer2]);
  });
});
