import type { AztecAddress } from '@aztec/aztec.js/addresses';
import type { Wallet } from '@aztec/aztec.js/wallet';
import { ScopeTestContract } from '@aztec/noir-test-contracts.js/ScopeTest';

import { setup } from './fixtures/utils.js';

describe('e2e scope isolation', () => {
  let wallet: Wallet;
  let accounts: AztecAddress[];
  let teardown: () => Promise<void>;
  let contract: ScopeTestContract;

  let alice: AztecAddress;
  let bob: AztecAddress;
  let charlie: AztecAddress;

  beforeAll(async () => {
    ({ teardown, wallet, accounts } = await setup(3));
    [alice, bob, charlie] = accounts;

    contract = await ScopeTestContract.deploy(wallet).send({ from: alice });

    // Alice creates a note for herself (used by multiple tests below)
    await contract.methods.create_note(alice, 42).send({ from: alice });
  });

  afterAll(() => teardown());

  it('owner can read own notes', async () => {
    const value = await contract.methods.read_note(alice).simulate({ from: alice });
    expect(value).toEqual(42n);
  });

  it('another account cannot read notes belonging to a different account', async () => {
    await expect(contract.methods.read_note(alice).simulate({ from: bob })).rejects.toThrow(/Failed to get a note/);
  });

  it('another account cannot create notes for a different account', async () => {
    await expect(contract.methods.create_note(charlie, 99).send({ from: bob })).rejects.toThrow(
      /Key validation request denied/,
    );
  });

  it('each account maintains isolated state on a shared wallet', async () => {
    await contract.methods.create_note(bob, 100).send({ from: bob });
    await contract.methods.create_note(charlie, 200).send({ from: charlie });

    const aliceValue = await contract.methods.read_note(alice).simulate({ from: alice });
    const bobValue = await contract.methods.read_note(bob).simulate({ from: bob });
    const charlieValue = await contract.methods.read_note(charlie).simulate({ from: charlie });

    expect(aliceValue).toEqual(42n);
    expect(bobValue).toEqual(100n);
    expect(charlieValue).toEqual(200n);
  });
});
