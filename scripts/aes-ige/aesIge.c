// AES-256-IGE for MTProto (src/lib/crypto/utils/aesIGE.ts), on little-endian words. Why tables and not SIMD: README.md.
typedef unsigned int u32;
typedef unsigned char u8;

#define ROUNDS 14
#define ROTL(x, n) __builtin_rotateleft32(x, n)
#define EXPORT(name) __attribute__((export_name(#name))) name
#define BYTE(x, n) (((x) >> (8 * (n))) & 255)

static u8 sbox[256], inverse_sbox[256];
static u32 encrypt_table[4][256], decrypt_table[4][256];
static u32 round_keys[4 * (ROUNDS + 1)];
static u32 previous_input[4], previous_output[4];
static int encrypting;

// * the key (32 bytes) and the IV (32 bytes) for start(), then the blocks for update(), which it answers in place
static u32 buffer[65536 / 4];

static u8 times2(u8 x) {
  return (x << 1) ^ ((x >> 7) * 0x1b);
}

static void make_tables(void) {
  u8 p = 1, q = 1; // * q is always the inverse of p
  do {
    p ^= times2(p);
    q ^= q << 1;
    q ^= q << 2;
    q ^= q << 4;
    if(q & 0x80) q ^= 9;
    u32 s = q * 0x101u;
    sbox[p] = q ^ (s >> 7) ^ (s >> 6) ^ (s >> 5) ^ (s >> 4) ^ 0x63;
  } while(p != 1);
  sbox[0] = 0x63;

  for(int i = 0; i < 256; ++i) inverse_sbox[sbox[i]] = i;

  for(int i = 0; i < 256; ++i) {
    u8 s = sbox[i], s2 = times2(s);
    u8 v = inverse_sbox[i], v2 = times2(v), v4 = times2(v2), v8 = times2(v4);
    u32 e = s2 | s << 8 | s << 16 | (u32)(s2 ^ s) << 24;
    u32 d = (v8 ^ v4 ^ v2) | (v8 ^ v) << 8 | (v8 ^ v4 ^ v) << 16 | (u32)(v8 ^ v2 ^ v) << 24;
    for(int n = 0; n < 4; ++n) {
      encrypt_table[n][i] = ROTL(e, 8 * n);
      decrypt_table[n][i] = ROTL(d, 8 * n);
    }
  }
}

static u32 substitute(const u8 *box, u32 a, u32 b, u32 c, u32 d) {
  return box[BYTE(a, 0)] | box[BYTE(b, 1)] << 8 | box[BYTE(c, 2)] << 16 | (u32)box[BYTE(d, 3)] << 24;
}

static u32 mix(u32 table[4][256], u32 a, u32 b, u32 c, u32 d) {
  return table[0][BYTE(a, 0)] ^ table[1][BYTE(b, 1)] ^ table[2][BYTE(c, 2)] ^ table[3][BYTE(d, 3)];
}

static void expand_key(const u32 *key) {
  u32 k[4 * (ROUNDS + 1)];
  u8 rcon = 1;
  for(int i = 0; i < 4 * (ROUNDS + 1); ++i) {
    if(i < 8) {
      k[i] = key[i];
      continue;
    }

    u32 t = k[i - 1];
    if(i % 8 == 0) {
      t = ROTL(t, 24);
      t = substitute(sbox, t, t, t, t) ^ rcon;
      rcon = times2(rcon);
    } else if(i % 8 == 4) {
      t = substitute(sbox, t, t, t, t);
    }
    k[i] = k[i - 8] ^ t;
  }

  for(int r = 0; r <= ROUNDS; ++r) {
    for(int i = 0; i < 4; ++i) {
      u32 t = k[4 * (encrypting ? r : ROUNDS - r) + i];
      if(!encrypting && r && r < ROUNDS) {
        t = substitute(sbox, t, t, t, t);
        t = mix(decrypt_table, t, t, t, t);
      }
      round_keys[4 * r + i] = t;
    }
  }
}

u32 *EXPORT(data)(void) {
  return buffer;
}

void EXPORT(start)(int encrypt) {
  if(!sbox[0]) make_tables();
  encrypting = encrypt;
  expand_key(buffer);
  // * the IV is the ciphertext block "before the first", then the plaintext one
  for(int i = 0; i < 4; ++i) {
    previous_output[i] = buffer[(encrypt ? 8 : 12) + i];
    previous_input[i] = buffer[(encrypt ? 12 : 8) + i];
  }
}

// * the shifted rows go the other way round when decrypting: b and d change places
#define CRYPT(TABLE, BOX, B, D) \
  for(; blocks--; block += 4) { \
    u32 in0 = block[0], in1 = block[1], in2 = block[2], in3 = block[3]; \
    const u32 *k = round_keys; \
    u32 s[4] = {in0 ^ y0 ^ k[0], in1 ^ y1 ^ k[1], in2 ^ y2 ^ k[2], in3 ^ y3 ^ k[3]}, t[4]; \
    for(int r = 1; r < ROUNDS; ++r) { \
      k += 4; \
      t[0] = mix(TABLE, s[0], s[B], s[2], s[D]) ^ k[0]; \
      t[1] = mix(TABLE, s[1], s[(1 + B) & 3], s[3], s[(1 + D) & 3]) ^ k[1]; \
      t[2] = mix(TABLE, s[2], s[(2 + B) & 3], s[0], s[(2 + D) & 3]) ^ k[2]; \
      t[3] = mix(TABLE, s[3], s[(3 + B) & 3], s[1], s[(3 + D) & 3]) ^ k[3]; \
      s[0] = t[0]; s[1] = t[1]; s[2] = t[2]; s[3] = t[3]; \
    } \
    k += 4; \
    y0 = substitute(BOX, s[0], s[B], s[2], s[D]) ^ k[0] ^ x0; \
    y1 = substitute(BOX, s[1], s[(1 + B) & 3], s[3], s[(1 + D) & 3]) ^ k[1] ^ x1; \
    y2 = substitute(BOX, s[2], s[(2 + B) & 3], s[0], s[(2 + D) & 3]) ^ k[2] ^ x2; \
    y3 = substitute(BOX, s[3], s[(3 + B) & 3], s[1], s[(3 + D) & 3]) ^ k[3] ^ x3; \
    block[0] = y0; block[1] = y1; block[2] = y2; block[3] = y3; \
    x0 = in0; x1 = in1; x2 = in2; x3 = in3; \
  }

void EXPORT(update)(int blocks) {
  u32 *block = buffer;
  u32 x0 = previous_input[0], x1 = previous_input[1], x2 = previous_input[2], x3 = previous_input[3];
  u32 y0 = previous_output[0], y1 = previous_output[1], y2 = previous_output[2], y3 = previous_output[3];

  if(encrypting) {
    CRYPT(encrypt_table, sbox, 1, 3)
  } else {
    CRYPT(decrypt_table, inverse_sbox, 3, 1)
  }

  previous_input[0] = x0; previous_input[1] = x1; previous_input[2] = x2; previous_input[3] = x3;
  previous_output[0] = y0; previous_output[1] = y1; previous_output[2] = y2; previous_output[3] = y3;
}
