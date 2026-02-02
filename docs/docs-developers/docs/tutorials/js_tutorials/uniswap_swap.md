---
title: "Cross-Chain Token Swap (L1 <> L2)"
sidebar_position: 2
description: "Build a cross-chain token swap that exits L2, swaps on L1, and deposits the output back to L2 using Aztec's messaging protocol."
references: ["docs/examples/contracts/example_uniswap/*", "docs/examples/solidity/example_swap/*", "docs/examples/ts/example_swap/*"]
---

## Why Build a Cross-Chain Swap?

DeFi liquidity lives on Ethereum L1. Users with tokens on Aztec L2 need a way to access L1 DEXs like Uniswap without manually bridging tokens back and forth. A cross-chain swap automates this: the user initiates the swap on L2, and the protocol handles exiting to L1, performing the swap, and depositing the output back to L2.

This tutorial walks you through building a version of this flow. You will learn how **L2-to-L1 messages** work and how multiple contracts across two chains coordinate to execute a single user action.

Before starting, make sure you have the Aztec local network running at version #include_aztec_version. Check out [the local network guide](../../../getting_started_on_local_network.md) for setup instructions.

## What You'll Build

```mermaid
graph TB
    subgraph L2["Aztec (L2)"]
        User["User"]
        UniL2["ExampleUniswap<br/>(Noir)"]
        BridgeA["TokenBridge A"]
        BridgeB["TokenBridge B"]
        TokenA["Token A (WETH)"]
        TokenB["Token B (DAI)"]
    end

    subgraph L1["Ethereum (L1)"]
        UniL1["ExampleUniswapPortal<br/>(Solidity)"]
        PortalA["ExampleTokenPortal A"]
        PortalB["ExampleTokenPortal B"]
        ERC20A["WETH (ERC20)"]
        ERC20B["DAI (ERC20)"]
    end

    User -->|"1. swap_public()"| UniL2
    UniL2 -->|"2. Transfer WETH"| TokenA
    UniL2 -->|"3. Exit to L1"| BridgeA
    UniL2 -->|"4. L2→L1 msg"| UniL1

    BridgeA -->|"5. L2→L1 msg"| PortalA

    UniL1 -->|"6. Consume msg 1"| PortalA
    UniL1 -->|"7. Consume msg 2"| UniL1
    UniL1 -->|"8. Mock swap"| ERC20B
    UniL1 -->|"9. Deposit DAI"| PortalB

    PortalB -->|"10. L1→L2 msg"| BridgeB
    BridgeB -->|"11. Mint DAI"| TokenB
    TokenB -->|"12. DAI to user"| User
```

Each swap generates **two L2-to-L1 messages**:

1. **Token bridge exit** - Instructs the token portal to release input tokens to the uniswap portal
2. **Swap intent** - Proves the user authorized this exact swap with these exact parameters

Both messages must be consumed on L1 before the swap executes. This two-message pattern prevents anyone from stealing funds or changing swap parameters.

## Part 1: Token Portal (Solidity)

The token portal handles depositing tokens from L1 to L2 and withdrawing from L2 to L1. This version hardcodes `caller_on_l1` to `address(0)` (meaning anyone can execute the withdrawal).

#include_code example_token_portal /docs/examples/solidity/example_swap/ExampleTokenPortal.sol solidity

Key functions:

- `depositToAztecPublic` - Locks ERC20 tokens and sends an L1→L2 message for public minting
- `depositToAztecPrivate` - Same but for private minting
- `withdraw` - Consumes an L2→L1 message and releases tokens

The content hash in each function uses `abi.encodeWithSignature` to include a function selector. This makes each message type unique, preventing a deposit message from being confused with a withdrawal message.

#include_code deposit_to_aztec_public /docs/examples/solidity/example_swap/ExampleTokenPortal.sol solidity

#include_code withdraw /docs/examples/solidity/example_swap/ExampleTokenPortal.sol solidity

## Part 2: Uniswap Portal (Solidity)

The uniswap portal orchestrates the swap on L1. It consumes two L2→L1 messages, performs the swap, and deposits the output back to L2.

:::note Mock Swap
This tutorial uses a mock 1:1 swap instead of a real Uniswap V3 router. The portal must be pre-funded with output tokens. The important part is the **message-passing pattern**, not the swap itself.
:::

#include_code example_uniswap_portal /docs/examples/solidity/example_swap/ExampleUniswapPortal.sol solidity

The public swap function consumes two messages and deposits the output:

#include_code swap_public /docs/examples/solidity/example_swap/ExampleUniswapPortal.sol solidity

The private swap follows the same pattern but deposits output tokens privately:

#include_code swap_private /docs/examples/solidity/example_swap/ExampleUniswapPortal.sol solidity

## Part 3: Uniswap Contract (Noir)

The L2 contract handles the user-facing logic: transferring input tokens, calling the bridge to exit to L1, and creating the swap intent message.

### Setup

The contract stores the portal address and imports the `Token` and `TokenBridge` contracts:

#include_code example_uniswap_setup /docs/examples/contracts/example_uniswap/src/main.nr rust

### Public Swap

The public swap transfers tokens from the sender to the contract, exits them to L1 via the bridge, and sends a swap intent message:

#include_code swap_public /docs/examples/contracts/example_uniswap/src/main.nr rust

### Private Swap

The private swap is similar but uses `transfer_to_public` (private to public transfer) and `enqueue_self` instead of `call_self`:

#include_code swap_private /docs/examples/contracts/example_uniswap/src/main.nr rust

### Bridge Helper

Both flows share this internal function that approves the bridge to burn tokens and exits them to L1:

#include_code approve_bridge_and_exit /docs/examples/contracts/example_uniswap/src/main.nr rust

### Content Hash Helpers

The content hashes must match exactly between L2 (Noir) and L1 (Solidity). Here are the hash computation functions:

#include_code swap_public_content_hash /docs/examples/contracts/example_uniswap/src/util.nr rust

#include_code swap_private_content_hash /docs/examples/contracts/example_uniswap/src/util.nr rust

## Part 4: Public Swap Flow (TypeScript)

Now you can tie everything together in a TypeScript script. Start by setting up clients and deploying all contracts:

#include_code setup /docs/examples/ts/example_swap/index.ts typescript

### Deploy L1 Contracts

Deploy two ERC20 tokens, two token portals, and the uniswap portal:

#include_code deploy_l1 /docs/examples/ts/example_swap/index.ts typescript

### Deploy L2 Contracts

Deploy L2 tokens (using `TokenContract` from `@aztec/noir-contracts.js`), bridges, and the uniswap contract:

#include_code deploy_l2 /docs/examples/ts/example_swap/index.ts typescript

### Initialize and Fund

Initialize all portals and mint tokens:

#include_code initialize /docs/examples/ts/example_swap/index.ts typescript

Fund the user with input tokens and pre-fund the uniswap portal with output tokens:

#include_code fund /docs/examples/ts/example_swap/index.ts typescript

### Deposit to L2

Bridge WETH from L1 to L2:

#include_code deposit_to_l2 /docs/examples/ts/example_swap/index.ts typescript

Claim the deposited tokens on L2:

#include_code claim_on_l2 /docs/examples/ts/example_swap/index.ts typescript

### Execute the Swap

Initiate the swap on L2:

#include_code public_swap /docs/examples/ts/example_swap/index.ts typescript

Wait for the block to be proven, then consume the L2→L1 messages on L1:

#include_code wait_for_proof /docs/examples/ts/example_swap/index.ts typescript

#include_code consume_l1_messages /docs/examples/ts/example_swap/index.ts typescript

Finally, claim the output DAI on L2:

#include_code claim_output /docs/examples/ts/example_swap/index.ts typescript

## Public vs Private Comparison

| Aspect | Public Swap | Private Swap |
|--------|------------|-------------|
| **L2 function** | `swap_public()` | `swap_private()` |
| **Token transfer** | `transfer_in_public` (public→public) | `transfer_to_public` (private→public) |
| **Bridge call** | `call_self` (immediate) | `enqueue_self` (deferred) |
| **L1 deposit** | `depositToAztecPublic` | `depositToAztecPrivate` |
| **L2 claim** | `claim_public` | `claim_private` |
| **Visibility** | Swap amount and recipient visible | Swap amount visible, recipient hidden |

The private flow hides *who* is swapping, but the amounts are visible on L1 because the token bridge exit is a public operation. The output deposit can be claimed privately, so the final recipient is hidden.

## What You Built

A complete cross-chain token swap system with:

1. **L1 Contracts** (Solidity)
   - `ExampleERC20`: Minimal ERC20 tokens for testing
   - `ExampleTokenPortal`: Handles L1↔L2 token deposits and withdrawals
   - `ExampleUniswapPortal`: Orchestrates the swap by consuming two L2→L1 messages

2. **L2 Contract** (Noir)
   - `ExampleUniswap`: User-facing contract that initiates the swap, exits tokens to L1, and sends the swap intent message

3. **Message Flow**
   - User calls `swap_public` on L2
   - Two L2→L1 messages are created (bridge exit + swap intent)
   - L1 portal consumes both messages, swaps, and deposits output back to L2
   - User claims output tokens on L2

## Next Steps

- Extend with a real Uniswap V3 integration instead of the mock swap
- Add slippage protection with meaningful `minimum_output_amount` values
- Implement the private swap flow end-to-end in the TypeScript script
- Explore [cross-chain messaging](../../aztec-nr/framework-description/ethereum-aztec-messaging/index.md) in depth

:::tip Learn More
- [Token bridge tutorial](./token_bridge.md) - NFT bridge example
- [Cross-chain messaging reference](../../aztec-nr/framework-description/ethereum-aztec-messaging/index.md)
:::
