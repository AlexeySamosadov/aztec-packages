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
  type Ordered,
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

interface OrderedFunctionCall {
  call: FunctionCall;
  counter: number;
}

/**
 * Detection: Check if a call is a public static (view) function.
 */
export function isPublicStaticCall(call: FunctionCall): boolean {
  return call.type === FunctionType.PUBLIC && call.isStatic === true;
}

/**
 * Extract public static calls from an execution payload.
 * Returns two arrays: eligible calls for optimization, and other calls.
 */
export function extractPublicStaticCalls(payload: ExecutionPayload): {
  publicStaticCalls: OrderedFunctionCall[];
  otherCalls: OrderedFunctionCall[];
} {
  const publicStaticCalls: OrderedFunctionCall[] = [];
  const otherCalls: OrderedFunctionCall[] = [];

  payload.calls.forEach((call, i) => {
    if (isPublicStaticCall(call)) {
      publicStaticCalls.push({ call, counter: i });
    } else {
      otherCalls.push({ call, counter: i });
    }
  });

  return { publicStaticCalls, otherCalls };
}

/**
 * Optimize a batch of public static calls (up to MAX_ENQUEUED_CALLS_PER_CALL).
 *
 * This is the core optimization: instead of going through account entrypoint
 * and private execution, we directly call node.simulatePublicCalls.
 *
 * @param publicStaticCalls - Array of public static function calls to optimize (max 32)
 * @param from - The account address making the call
 * @param chainInfo - Chain information including chainId and version
 * @param gasSettings - Gas settings for the transaction
 * @param blockHeader - Block header to use as anchor block
 * @returns TxSimulationResult with public return values
 */
async function optimizeBatch(
  node: AztecNode,
  publicStaticCalls: FunctionCall[],
  from: AztecAddress,
  chainInfo: ChainInfo,
  gasSettings: GasSettings,
  blockHeader: BlockHeader,
): Promise<TxSimulationResult> {
  const startTime = Date.now();
  // Step 1: Build TxContext with real values
  const txContext = new TxContext(chainInfo.chainId, chainInfo.version, gasSettings);

  // Step 2: Encode public function calls as calldata and create PublicCallRequests
  const publicFunctionCalldata: HashedValues[] = [];

  for (const call of publicStaticCalls) {
    const calldata = await HashedValues.fromCalldata([call.selector.toField(), ...call.args]);
    publicFunctionCalldata.push(calldata);
  }

  const publicCallRequests = makeTuple(MAX_ENQUEUED_CALLS_PER_CALL, i => {
    const call = publicStaticCalls[i];
    const publicCallRequest = new PublicCallRequest(from, call.to, call.isStatic, publicFunctionCalldata[i]!.hash);
    // Counter starts at 1 (minRevertibleSideEffectCounter) so all calls are revertible
    return new CountedPublicCallRequest(publicCallRequest, i + 1);
  });

  // Step 3: Create PrivateCircuitPublicInputs with real values and public call requests
  // makeTuple already creates a properly typed fixed-size array
  const publicCallRequestsArray: ClaimedLengthArray<CountedPublicCallRequest, typeof MAX_ENQUEUED_CALLS_PER_CALL> =
    new ClaimedLengthArray(
      publicCallRequests as Tuple<CountedPublicCallRequest, typeof MAX_ENQUEUED_CALLS_PER_CALL>,
      publicStaticCalls.length, // claimed length is the actual number of calls
    );

  const publicInputs = PrivateCircuitPublicInputs.from({
    ...PrivateCircuitPublicInputs.empty(),
    anchorBlockHeader: blockHeader,
    txContext: txContext,
    publicCallRequests: publicCallRequestsArray,
    startSideEffectCounter: new Fr(0),
    endSideEffectCounter: new Fr(publicStaticCalls.length + 1), // Cover all counters from 1 to length
  });

  // Step 4: Create empty entrypoint - minimal structure with no real execution
  const emptyEntrypoint = new PrivateCallExecutionResult(
    Buffer.alloc(0), // acir: empty bytecode
    Buffer.alloc(0), // vk: empty verification key
    new Map(), // partialWitness: empty
    publicInputs, // publicInputs: with real anchorBlockHeader, txContext, and publicCallRequests
    [], // newNotes: no notes
    new Map(), // noteHashNullifierCounterMap: empty
    [], // returnValues: no private return values
    [], // offchainEffects: none
    [], // preTags: none
    [], // nestedExecutionResults: no nested calls
    [], // contractClassLogs: none
  );

  // Step 5: Create PrivateExecutionResult with just public call requests
  const privateResult = new PrivateExecutionResult(
    emptyEntrypoint,
    Fr.random(), // firstNullifier
    publicFunctionCalldata,
  );

  // Step 6: Generate simulated proving result
  // This creates the kernel outputs as if private execution occurred
  // Note: Cast to any since ContractStore expects a full class instance
  // but generateSimulatedProvingResult only uses getDebugFunctionName
  const provingResult = await generateSimulatedProvingResult(
    privateResult,
    (_contractAddress: AztecAddress, _functionSelector: FunctionSelector) => Promise.resolve(''),
    1, // minRevertibleSideEffectCounter - all our calls have counter >= 1
  );

  // Step 7: Build Tx from kernel outputs
  const tx = await Tx.create({
    data: provingResult.publicInputs,
    chonkProof: ChonkProof.empty(),
    contractClassLogFields: [],
    publicFunctionCalldata: publicFunctionCalldata,
  });

  // Step 8: Simulate public calls on the node with fee enforcement disabled
  const publicOutput = await node.simulatePublicCalls(tx, true /* skipFeeEnforcement */);

  const timing = Date.now() - startTime;

  // Step 9: Return TxSimulationResult with timing
  return new TxSimulationResult(
    privateResult,
    provingResult.publicInputs,
    publicOutput,
    undefined, // stats will be populated by caller
  );
}

/**
 * Optimize public static calls by batching into groups of MAX_ENQUEUED_CALLS_PER_CALL.
 *
 * @param publicStaticCalls - Array of public static function calls to optimize
 * @param from - The account address making the call
 * @param chainInfo - Chain information including chainId and version
 * @param gasSettings - Gas settings for the transaction
 * @param blockHeader - Block header to use as anchor block
 * @returns Array of TxSimulationResult (one per batch)
 */
export async function optimizePublicStaticCalls(
  node: AztecNode,
  publicStaticCalls: FunctionCall[],
  from: AztecAddress,
  chainInfo: any,
  gasSettings: GasSettings,
  blockHeader: BlockHeader,
): Promise<TxSimulationResult[]> {
  const batches: FunctionCall[][] = [];

  // Split into batches of MAX_ENQUEUED_CALLS_PER_CALL
  for (let i = 0; i < publicStaticCalls.length; i += MAX_ENQUEUED_CALLS_PER_CALL) {
    batches.push(publicStaticCalls.slice(i, i + MAX_ENQUEUED_CALLS_PER_CALL));
  }

  const results: TxSimulationResult[] = [];

  for (const batch of batches) {
    const result = await optimizeBatch(node, batch, from, chainInfo, gasSettings, blockHeader);
    results.push(result);
  }

  return results;
}

/**
 * Build the final merged TxSimulationResult from both paths.
 *
 * @param optimizedResults - Results from optimizer batches
 * @param normalResult - Result from normal simulation (null if all calls were optimized)
 * @param orderedReturnValues - Return values merged in original call order
 * @returns A single TxSimulationResult combining both paths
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
    otherResult?.stats, // Stats only available from normal simulation
  );
}
