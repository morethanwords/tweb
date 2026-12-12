import {
  computeSharedSecret,
  computeSharedSecretWithCurve25519,
  ed25519GenerateKeyPair,
  ed25519KeyPairFromSeed,
  ed25519Sign,
  ed25519Verify,
  randomBytes
} from './crypto';

export class PrivateKey {
  private secretKey: Uint8Array | undefined;
  readonly publicKeyBytes: Uint8Array;

  private constructor(secretKey: Uint8Array, publicKey: Uint8Array) {
    if(secretKey.length !== 64) {
      throw new Error(`PrivateKey: libsodium secret must be 64 bytes, got ${secretKey.length}`);
    }
    if(publicKey.length !== 32) {
      throw new Error(`PrivateKey: public must be 32 bytes, got ${publicKey.length}`);
    }
    this.secretKey = secretKey;
    this.publicKeyBytes = publicKey;
  }

  private secret(): Uint8Array {
    if(!this.secretKey) throw new Error('PrivateKey: already destroyed');
    return this.secretKey;
  }

  public static generate(): PrivateKey {
    const kp = ed25519GenerateKeyPair();
    return new PrivateKey(kp.secretKey, kp.publicKey);
  }

  public static generateTemporary(): PrivateKey {
    return PrivateKey.generate();
  }

  public static fromSeed(seed: Uint8Array): PrivateKey {
    if(seed.length !== 32) throw new Error(`PrivateKey.fromSeed: need 32 bytes, got ${seed.length}`);
    const kp = ed25519KeyPairFromSeed(seed);
    return new PrivateKey(kp.secretKey, kp.publicKey);
  }

  public publicKey(): PublicKey {
    return new PublicKey(this.publicKeyBytes);
  }

  public sign(message: Uint8Array): Uint8Array {
    return ed25519Sign(this.secret(), message);
  }

  // TdE2E shared secret: both keys to Curve25519, X25519, then HMAC-SHA512("tde2e_shared_secret", output)[0:32] — required for tdlib interop.
  public ecdh(theirPublic: PublicKey): Promise<Uint8Array> {
    return computeSharedSecret(this.secret(), theirPublic.bytes);
  }

  // The peer's key is a raw Curve25519 public (NOT Ed25519).
  public ecdhWithCurve25519(curvePublicKey: Uint8Array): Promise<Uint8Array> {
    if(curvePublicKey.length !== 32) {
      throw new Error(`ecdhWithCurve25519: pub must be 32 bytes, got ${curvePublicKey.length}`);
    }
    return computeSharedSecretWithCurve25519(this.secret(), curvePublicKey);
  }

  public destroy(): void {
    if(this.secretKey) {
      this.secretKey.fill(0);
      this.secretKey = undefined;
    }
  }
}

export class PublicKey {
  readonly bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    if(bytes.length !== 32) {
      throw new Error(`PublicKey: must be 32 bytes, got ${bytes.length}`);
    }
    this.bytes = new Uint8Array(bytes);
  }

  public verify(message: Uint8Array, signature: Uint8Array): boolean {
    if(signature.length !== 64) return false;
    return ed25519Verify(this.bytes, message, signature);
  }

  public equals(other: PublicKey): boolean {
    if(this.bytes.length !== other.bytes.length) return false;
    for(let i = 0; i < this.bytes.length; i++) {
      if(this.bytes[i] !== other.bytes[i]) return false;
    }
    return true;
  }
}

export function generateNonce(size = 32): Uint8Array {
  return randomBytes(size);
}
