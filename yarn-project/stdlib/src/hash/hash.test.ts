import { times } from '@aztec/foundation/collection';
import { Fr } from '@aztec/foundation/curves/bn254';
import { EthAddress } from '@aztec/foundation/eth-address';
import { setupCustomSnapshotSerializers } from '@aztec/foundation/testing';
import { updateInlineTestData } from '@aztec/foundation/testing/files';

import { AztecAddress } from '../aztec-address/index.js';
import { makeAztecAddress } from '../tests/factories.js';
import {
  computeL2ToL1MessageHash,
  computeNoteHashNonce,
  computePublicDataTreeLeafSlot,
  computePublicDataTreeValue,
  computeSecretHash,
  computeSiloedPrivateLogFirstField,
  computeUniqueNoteHash,
  computeVarArgsHash,
  siloNoteHash,
  siloNullifier,
} from './hash.js';

describe('hash', () => {
  setupCustomSnapshotSerializers(expect);

  it('computes unique siloed note hash', async () => {
    const innerNoteHash = new Fr(1);
    const contractAddress = new AztecAddress(new Fr(2));
    const firstNullifier = new Fr(3);
    const noteIndexInTx = 4;

    const siloedNoteHash = await siloNoteHash(contractAddress, innerNoteHash);
    expect(siloedNoteHash.toString()).toMatchInlineSnapshot(
      '"0x25c6e1ff11ebe8712f6679c1e233747cef0764134ebbd5b4be7ef86361b65678"',
    );

    const noteNonce = await computeNoteHashNonce(firstNullifier, noteIndexInTx);
    expect(noteNonce.toString()).toMatchInlineSnapshot(
      '"0x00d1822a50401fa018b1a750791853d7064ed6693569287c1273072c6fee5988"',
    );

    const uniqueSiloedNoteHash = await computeUniqueNoteHash(noteNonce, siloedNoteHash);
    expect(uniqueSiloedNoteHash.toString()).toMatchInlineSnapshot(
      '"0x231280391fd4b3cf3f777c3c25989e4c1ff363cc4c9632d9ba768fbecda8fca4"',
    );

    // Run with AZTEC_GENERATE_TEST_DATA=1 to update noir test data
    updateInlineTestData(
      'noir-projects/noir-protocol-circuits/crates/types/src/hash.nr',
      'siloed_note_hash_from_ts',
      siloedNoteHash.toString(),
    );
    updateInlineTestData(
      'noir-projects/noir-protocol-circuits/crates/types/src/hash.nr',
      'note_hash_nonce_from_ts',
      noteNonce.toString(),
    );
    updateInlineTestData(
      'noir-projects/noir-protocol-circuits/crates/types/src/hash.nr',
      'unique_siloed_note_hash_from_ts',
      uniqueSiloedNoteHash.toString(),
    );
  });

  it('computes siloed nullifier', async () => {
    const contractAddress = new AztecAddress(new Fr(123));
    const innerNullifier = new Fr(456);
    const res = await siloNullifier(contractAddress, innerNullifier);
    expect(res.toString()).toMatchInlineSnapshot(
      '"0x01438daee7b451550624e494a5e031936f8992f20997330ea6cfc51e785fd266"',
    );

    // Run with AZTEC_GENERATE_TEST_DATA=1 to update noir test data
    updateInlineTestData(
      'noir-projects/noir-protocol-circuits/crates/types/src/hash.nr',
      'siloed_nullifier_from_ts',
      res.toString(),
    );
  });

  it('computes siloed private log first field', async () => {
    const contractAddress = new AztecAddress(new Fr(123));
    const field = new Fr(456);
    const res = await computeSiloedPrivateLogFirstField(contractAddress, field);
    expect(res.toString()).toMatchInlineSnapshot(
      '"0x1610068a41b0e11b976780200c15b2e5b1538182def234b2197a38db81b2a322"',
    );

    // Run with AZTEC_GENERATE_TEST_DATA=1 to update noir test data
    updateInlineTestData(
      'noir-projects/noir-protocol-circuits/crates/types/src/hash.nr',
      'siloed_private_log_first_field_from_ts',
      res.toString(),
    );
  });

  it('computes public data tree value', () => {
    const value = new Fr(3n);
    const res = computePublicDataTreeValue(value);
    expect(res).toMatchSnapshot();
  });

  it('computes public data tree leaf slot', async () => {
    const contractAddress = makeAztecAddress();
    const value = new Fr(3n);
    const res = await computePublicDataTreeLeafSlot(contractAddress, value);
    expect(res).toMatchSnapshot();
  });

  it('hashes empty function args', async () => {
    const res = await computeVarArgsHash([]);
    expect(res).toMatchSnapshot();
  });

  it('hashes function args', async () => {
    const args = times(8, i => new Fr(i));
    const res = await computeVarArgsHash(args);
    expect(res).toMatchSnapshot();
  });

  it('hashes many function args', async () => {
    const args = times(200, i => new Fr(i));
    const res = await computeVarArgsHash(args);
    expect(res).toMatchSnapshot();
  });

  it('compute secret message hash', async () => {
    const value = new Fr(8n);
    const hash = await computeSecretHash(value);
    expect(hash).toMatchSnapshot();
  });

  it('Var args hash matches noir', async () => {
    const args = times(100, i => new Fr(i));
    const res = await computeVarArgsHash(args);
    expect(res).toMatchSnapshot();

    // Value used in "compute_var_args_hash" test in hash.nr
    // console.log("hash", hash);
  });

  it('empty L2ToL1Message siloing matches Noir', () => {
    const nonEmptyHash = computeL2ToL1MessageHash({
      l2Sender: AztecAddress.fromField(new Fr(0)),
      l1Recipient: EthAddress.fromField(new Fr(0)),
      content: new Fr(0),
      rollupVersion: new Fr(0),
      chainId: new Fr(0),
    });

    expect(nonEmptyHash.toString()).toMatchInlineSnapshot(
      `"0x003b18c58c739716e76429634a61375c45b3b5cd470c22ab6d3e14cee23dd992"`,
    );

    // Run with AZTEC_GENERATE_TEST_DATA=1 to update noir test data
    updateInlineTestData(
      'noir-projects/noir-protocol-circuits/crates/types/src/hash.nr',
      'empty_l2_to_l1_msg_hash_from_ts',
      nonEmptyHash.toString(),
    );
  });

  it('L2ToL1Message siloing matches Noir', () => {
    const nonEmptyHash = computeL2ToL1MessageHash({
      l2Sender: AztecAddress.fromField(new Fr(3)),
      l1Recipient: EthAddress.fromField(new Fr(1)),
      content: new Fr(2),
      rollupVersion: new Fr(4),
      chainId: new Fr(5),
    });

    expect(nonEmptyHash.toString()).toMatchInlineSnapshot(
      `"0x0081edf209e087ad31b3fd24263698723d57190bd1d6e9fe056fc0c0a68ee661"`,
    );

    // Run with AZTEC_GENERATE_TEST_DATA=1 to update noir test data
    updateInlineTestData(
      'noir-projects/noir-protocol-circuits/crates/types/src/hash.nr',
      'l2_to_l1_msg_hash_from_ts',
      nonEmptyHash.toString(),
    );
  });
});
