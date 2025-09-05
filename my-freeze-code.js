// my-freeze-code.js
import { Connection, PublicKey, Keypair, ComputeBudgetProgram, TransactionMessage, VersionedTransaction } from '@solana/web3.js';
import { createFreezeAccountInstruction, getAssociatedTokenAddress, getAccount } from '@solana/spl-token';

export async function freezeHoldersOnce(payload) {
  const {
    rpcEndpoint,
    mintAddress,
    signerPrivateKey58,
    chunkSize = 100,
    priorityRate = 5000,
    decimals = 6,
    freezeThreshold = 0,
    whitelist = [],
    raydiumAuthority = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1'
  } = payload;

  try {
    // Initialize connection and keypair
    const connection = new Connection(rpcEndpoint, 'confirmed');
    const signer = Keypair.fromSecretKey(
      Buffer.from(signerPrivateKey58, 'base64')
    );

    const mintPublicKey = new PublicKey(mintAddress);
    const rayAuthPublicKey = new PublicKey(raydiumAuthority);
    const whitelistSet = new Set(whitelist.map(addr => new PublicKey(addr).toString()));

    // Fetch all token accounts
    const tokenAccounts = await connection.getTokenAccountsByOwner(rayAuthPublicKey, { mint: mintPublicKey });
    const accountsToFreeze = [];

    for (const { account } of tokenAccounts.value) {
      const tokenAccount = await getAccount(connection, account.pubkey);
      
      if (tokenAccount.isFrozen) continue;

      const owner = tokenAccount.owner.toString();
      if (whitelistSet.has(owner)) continue;

      const balance = Number(tokenAccount.amount) / 10 ** decimals;
      if (balance >= freezeThreshold) continue;

      accountsToFreeze.push(tokenAccount.address);
    }

    // Process in chunks
    const chunks = [];
    for (let i = 0; i < accountsToFreeze.length; i += chunkSize) {
      chunks.push(accountsToFreeze.slice(i, i + chunkSize));
    }

    let frozenCount = 0;
    for (const chunk of chunks) {
      const instructions = [
        ComputeBudgetProgram.setComputeUnitPrice({ microLamports: priorityRate }),
        ...chunk.map(account => 
          createFreezeAccountInstruction(
            account,
            mintPublicKey,
            rayAuthPublicKey
          )
        )
      ];

      const blockhash = await connection.getLatestBlockhash();
      const messageV0 = new TransactionMessage({
        payerKey: signer.publicKey,
        recentBlockhash: blockhash.blockhash,
        instructions
      }).compileToV0Message();

      const transaction = new VersionedTransaction(messageV0);
      transaction.sign([signer]);

      const txid = await connection.sendTransaction(transaction);
      await connection.confirmTransaction(txid);
      frozenCount += chunk.length;
    }

    return {
      frozenAccounts: frozenCount,
      message: `Successfully froze ${frozenCount} accounts`
    };

  } catch (error) {
    console.error('Freeze operation failed:', error);
    throw new Error(`Freeze failed: ${error.message}`);
  }
}