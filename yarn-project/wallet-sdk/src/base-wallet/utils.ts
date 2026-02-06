import type { AztecNode } from '@aztec/aztec.js/node';
import { MAX_ENQUEUED_CALLS_PER_CALL } from '@aztec/constants';
import type { ChainInfo } from '@aztec/entrypoints/interfaces';
import { makeTuple } from '@aztec/foundation/array';
import { Fr } from '@aztec/foundation/curves/bn254';
import type { Tuple } from '@aztec/foundation/serialize';
import { generateSimulatedProvingResult } from '@aztec/pxe/simulator';
import { type FunctionCall, FunctionSelector, FunctionType } from '@aztec/stdlib/abi';
import type { AztecAddress } from '@aztec/stdlib/aztec-address';
import type { GasSettings } from '@aztec/stdlib/gas';
import {
  ClaimedLengthArray,
  CountedPublicCallRequest,
  PrivateCircuitPublicInputs,
  PublicCallRequest,
} from '@aztec/stdlib/kernel';
import { ChonkProof } from '@aztec/stdlib/proofs';
import {
  type BlockHeader,
  type ExecutionPayload,
  HashedValues,
  NestedProcessReturnValues,
  PrivateCallExecutionResult,
  PrivateExecutionResult,
  PublicSimulationOutput,
  Tx,
  TxContext,
  TxSimulationResult,
} from '@aztec/stdlib/tx';

/** A function call tagged with its position in the original execution payload. */
interface OrderedFunctionCall {
  /** The function call. */
  call: FunctionCall;
  /** The original index of this call in the execution payload. */
  counter: number;
}

/**
 * Returns true if the call is a public static (view) function.
 * @param call - The function call to check.
 */
export function isPublicStaticCall(call: FunctionCall): boolean {
  return call.type === FunctionType.PUBLIC && call.isStatic === true;
}

/**
 * Separates an execution payload into public static calls (eligible for optimization)
 * and all other calls, preserving original ordering via counter indices.
 *
 * Only public static calls that appear before the first mutating (non-static) public call
 * are eligible for optimization. Any public static calls after a mutating public call must
 * go through the normal simulation path, since the mutating call may modify state they read.
 *
 * @param payload - The execution payload to split.
 */
export function extractOptimizablePublicStaticCalls(payload: ExecutionPayload): {
  /** Public static calls eligible for optimized simulation. */
  publicStaticCalls: OrderedFunctionCall[];
  /** All other calls (private, public non-static, utility). */
  otherCalls: OrderedFunctionCall[];
} {
  const publicStaticCalls: OrderedFunctionCall[] = [];
  const otherCalls: OrderedFunctionCall[] = [];

  let seenMutatingPublicCall = false;
  payload.calls.forEach((call, i) => {
    if (call.type === FunctionType.PUBLIC && !call.isStatic) {
      seenMutatingPublicCall = true;
    }
    if (!seenMutatingPublicCall && isPublicStaticCall(call)) {
      publicStaticCalls.push({ call, counter: i });
    } else {
      otherCalls.push({ call, counter: i });
    }
  });

  return { publicStaticCalls, otherCalls };
}

/**
 * Simulates a batch of public static calls by bypassing account entrypoint and private execution,
 * directly constructing a minimal Tx and calling node.simulatePublicCalls.
 *
 * @param node - The Aztec node to simulate on.
 * @param publicStaticCalls - Array of public static function calls (max MAX_ENQUEUED_CALLS_PER_CALL).
 * @param from - The account address making the calls.
 * @param chainInfo - Chain information (chainId and version).
 * @param gasSettings - Gas settings for the transaction.
 * @param blockHeader - Block header to use as anchor.
 * @param skipFeeEnforcement - Whether to skip fee enforcement during simulation.
 * @returns TxSimulationResult with public return values.
 */
async function optimizeBatch(
  node: AztecNode,
  publicStaticCalls: FunctionCall[],
  from: AztecAddress,
  chainInfo: ChainInfo,
  gasSettings: GasSettings,
  blockHeader: BlockHeader,
  skipFeeEnforcement: boolean,
): Promise<TxSimulationResult> {
  const txContext = new TxContext(chainInfo.chainId, chainInfo.version, gasSettings);

  const publicFunctionCalldata: HashedValues[] = [];
  for (const call of publicStaticCalls) {
    const calldata = await HashedValues.fromCalldata([call.selector.toField(), ...call.args]);
    publicFunctionCalldata.push(calldata);
  }

  const publicCallRequests = makeTuple(MAX_ENQUEUED_CALLS_PER_CALL, i => {
    const call = publicStaticCalls[i];
    if (!call) {
      return CountedPublicCallRequest.empty();
    }
    const publicCallRequest = new PublicCallRequest(from, call.to, call.isStatic, publicFunctionCalldata[i]!.hash);
    // Counter starts at 1 (minRevertibleSideEffectCounter) so all calls are revertible
    return new CountedPublicCallRequest(publicCallRequest, i + 1);
  });

  const publicCallRequestsArray: ClaimedLengthArray<CountedPublicCallRequest, typeof MAX_ENQUEUED_CALLS_PER_CALL> =
    new ClaimedLengthArray(
      publicCallRequests as Tuple<CountedPublicCallRequest, typeof MAX_ENQUEUED_CALLS_PER_CALL>,
      publicStaticCalls.length,
    );

  const publicInputs = PrivateCircuitPublicInputs.from({
    ...PrivateCircuitPublicInputs.empty(),
    anchorBlockHeader: blockHeader,
    txContext: txContext,
    publicCallRequests: publicCallRequestsArray,
    startSideEffectCounter: new Fr(0),
    endSideEffectCounter: new Fr(publicStaticCalls.length + 1),
  });

  // Minimal entrypoint structure — no real private execution, just public call requests
  const emptyEntrypoint = new PrivateCallExecutionResult(
    Buffer.alloc(0),
    Buffer.alloc(0),
    new Map(),
    publicInputs,
    [],
    new Map(),
    [],
    [],
    [],
    [],
    [],
  );

  const privateResult = new PrivateExecutionResult(emptyEntrypoint, Fr.random(), publicFunctionCalldata);

  const provingResult = await generateSimulatedProvingResult(
    privateResult,
    (_contractAddress: AztecAddress, _functionSelector: FunctionSelector) => Promise.resolve(''),
    1, // minRevertibleSideEffectCounter
  );

  provingResult.publicInputs.feePayer = from;

  const tx = await Tx.create({
    data: provingResult.publicInputs,
    chonkProof: ChonkProof.empty(),
    contractClassLogFields: [],
    publicFunctionCalldata: publicFunctionCalldata,
  });

  const publicOutput = await node.simulatePublicCalls(tx, skipFeeEnforcement);

  return new TxSimulationResult(privateResult, provingResult.publicInputs, publicOutput, undefined);
}

/**
 * Optimizes public static calls by splitting them into batches of MAX_ENQUEUED_CALLS_PER_CALL
 * and simulating each batch directly on the node.
 *
 * @param node - The Aztec node to simulate on.
 * @param publicStaticCalls - Array of public static function calls to optimize.
 * @param from - The account address making the calls.
 * @param chainInfo - Chain information (chainId and version).
 * @param gasSettings - Gas settings for the transaction.
 * @param blockHeader - Block header to use as anchor.
 * @param skipFeeEnforcement - Whether to skip fee enforcement during simulation.
 * @returns Array of TxSimulationResult, one per batch.
 */
export async function optimizePublicStaticCalls(
  node: AztecNode,
  publicStaticCalls: FunctionCall[],
  from: AztecAddress,
  chainInfo: ChainInfo,
  gasSettings: GasSettings,
  blockHeader: BlockHeader,
  skipFeeEnforcement: boolean = true,
): Promise<TxSimulationResult[]> {
  const batches: FunctionCall[][] = [];

  for (let i = 0; i < publicStaticCalls.length; i += MAX_ENQUEUED_CALLS_PER_CALL) {
    batches.push(publicStaticCalls.slice(i, i + MAX_ENQUEUED_CALLS_PER_CALL));
  }

  const results: TxSimulationResult[] = [];

  for (const batch of batches) {
    const result = await optimizeBatch(node, batch, from, chainInfo, gasSettings, blockHeader, skipFeeEnforcement);
    results.push(result);
  }

  return results;
}

/**
 * Merges simulation results from the normal and optimized (public static) paths,
 * interleaving return values back into original call order using counter arrays.
 * Stats are taken from the normal result only (the optimized path doesn't produce them).
 *
 * @param otherResult - Result from normal simulation (null if all calls were optimized).
 * @param otherReturnValuesOrder - Counter indices for the normal simulation return values.
 * @param optimizedResults - Results from optimized public static call batches.
 * @param optimizedReturnValuesOrder - Counter indices for the optimized return values.
 * @returns A single TxSimulationResult with return values in original call order.
 */
export function buildMergedSimulationResult(
  otherResult: TxSimulationResult | null,
  otherReturnValuesOrder: number[],
  optimizedResults: TxSimulationResult[],
  optimizedReturnValuesOrder: number[],
): TxSimulationResult {
  const orderedReturnValues: NestedProcessReturnValues[] = [];

  otherReturnValuesOrder.forEach(
    (counter, i) =>
      (orderedReturnValues[counter] =
        otherResult?.publicOutput?.publicReturnValues[i] ?? new NestedProcessReturnValues([])),
  );
  const publicStaticSimulationReturnValues = optimizedResults.flatMap(
    results => results.publicOutput?.publicReturnValues ?? new NestedProcessReturnValues([]),
  );

  optimizedReturnValuesOrder.forEach(
    (counter, i) =>
      (orderedReturnValues[counter] = publicStaticSimulationReturnValues[i] ?? new NestedProcessReturnValues([])),
  );

  const baseResult = otherResult ?? optimizedResults[0];

  const mergedPublicOutput: PublicSimulationOutput | undefined = baseResult.publicOutput
    ? {
        ...baseResult.publicOutput,
        publicReturnValues: orderedReturnValues,
      }
    : undefined;

  return new TxSimulationResult(
    baseResult.privateExecutionResult,
    baseResult.publicInputs,
    mergedPublicOutput,
    otherResult?.stats,
  );
}
