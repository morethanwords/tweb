/* The C side of src/vendor/opus-dred: libopus's API in calls JavaScript can
 * make. opus_*_ctl() is variadic, which a WebAssembly caller cannot reach, so
 * each control used goes through a function of fixed arity; the rest passes
 * straight through. */
#include <stdlib.h>
#include "opus.h"
#include "nnet.h"

#define EXPORT(name) __attribute__((export_name(#name)))

/* libopus reads the models in place and does not check that a blob parses
 * before it does (the WebRTC patch's WebRtcOpus_DnnWeightsAreWellFormed does
 * the same): 1 when it does. */
EXPORT(tg_dnn_weights_well_formed) int tg_dnn_weights_well_formed(const void *data, int len) {
  WeightArray *list = NULL;
  int count;
  if(!data || len <= 0) return 0;
  count = parse_weights(&list, data, len);
  free(list);
  return count > 0;
}

EXPORT(tg_encoder_create) OpusEncoder *tg_encoder_create(int fs, int channels, int application) {
  int error;
  OpusEncoder *st = opus_encoder_create(fs, channels, application, &error);
  return error == OPUS_OK ? st : NULL;
}

EXPORT(tg_encoder_destroy) void tg_encoder_destroy(OpusEncoder *st) {
  opus_encoder_destroy(st);
}

/* An OPUS_SET_* request that takes one opus_int32. */
EXPORT(tg_encoder_set) int tg_encoder_set(OpusEncoder *st, int request, int value) {
  return opus_encoder_ctl(st, request, (opus_int32)value);
}

/* An OPUS_GET_* request that answers one opus_int32, written to *value. */
EXPORT(tg_encoder_get) int tg_encoder_get(OpusEncoder *st, int request, opus_int32 *value) {
  return opus_encoder_ctl(st, request, value);
}

EXPORT(tg_encoder_set_dnn_blob) int tg_encoder_set_dnn_blob(OpusEncoder *st, const void *data, int len) {
  return opus_encoder_ctl(st, OPUS_SET_DNN_BLOB(data, len));
}

EXPORT(tg_encode_float) int tg_encode_float(OpusEncoder *st, const float *pcm, int frame_size, unsigned char *data, int max_data_bytes) {
  return opus_encode_float(st, pcm, frame_size, data, max_data_bytes);
}

EXPORT(tg_decoder_create) OpusDecoder *tg_decoder_create(int fs, int channels) {
  int error;
  OpusDecoder *st = opus_decoder_create(fs, channels, &error);
  return error == OPUS_OK ? st : NULL;
}

EXPORT(tg_decoder_destroy) void tg_decoder_destroy(OpusDecoder *st) {
  opus_decoder_destroy(st);
}

EXPORT(tg_decoder_set) int tg_decoder_set(OpusDecoder *st, int request, int value) {
  return opus_decoder_ctl(st, request, (opus_int32)value);
}

EXPORT(tg_decoder_reset) int tg_decoder_reset(OpusDecoder *st) {
  return opus_decoder_ctl(st, OPUS_RESET_STATE);
}

EXPORT(tg_decoder_set_dnn_blob) int tg_decoder_set_dnn_blob(OpusDecoder *st, const void *data, int len) {
  return opus_decoder_ctl(st, OPUS_SET_DNN_BLOB(data, len));
}

/* `data` NULL with `len` 0 conceals a lost frame; `fec` 1 decodes the
 * redundancy the packet carries for the one before it. */
EXPORT(tg_decode_float) int tg_decode_float(OpusDecoder *st, const unsigned char *data, int len, float *pcm, int frame_size, int fec) {
  return opus_decode_float(st, data, len, pcm, frame_size, fec);
}

EXPORT(tg_packet_get_nb_samples) int tg_packet_get_nb_samples(const unsigned char *data, int len, int fs) {
  return opus_packet_get_nb_samples(data, len, fs);
}

EXPORT(tg_dred_decoder_create) OpusDREDDecoder *tg_dred_decoder_create(void) {
  int error;
  OpusDREDDecoder *st = opus_dred_decoder_create(&error);
  return error == OPUS_OK ? st : NULL;
}

EXPORT(tg_dred_decoder_destroy) void tg_dred_decoder_destroy(OpusDREDDecoder *st) {
  opus_dred_decoder_destroy(st);
}

EXPORT(tg_dred_decoder_set_dnn_blob) int tg_dred_decoder_set_dnn_blob(OpusDREDDecoder *st, const void *data, int len) {
  return opus_dred_decoder_ctl(st, OPUS_SET_DNN_BLOB(data, len));
}

EXPORT(tg_dred_alloc) OpusDRED *tg_dred_alloc(void) {
  int error;
  OpusDRED *dred = opus_dred_alloc(&error);
  return error == OPUS_OK ? dred : NULL;
}

EXPORT(tg_dred_free) void tg_dred_free(OpusDRED *dred) {
  opus_dred_free(dred);
}

/* The DRED of a packet: how far back it reaches, in samples at `fs` (0: none),
 * with the silence at its far end in *dred_end. `defer` 1 only reads it (no
 * neural network runs), to tell whether a packet has DRED: tg_dred_process
 * finishes such a parse. */
EXPORT(tg_dred_parse) int tg_dred_parse(OpusDREDDecoder *st, OpusDRED *dred, const unsigned char *data, int len, int max_dred_samples, int fs, int *dred_end, int defer) {
  return opus_dred_parse(st, dred, data, len, max_dred_samples, fs, dred_end, defer);
}

EXPORT(tg_dred_process) int tg_dred_process(OpusDREDDecoder *st, const OpusDRED *src, OpusDRED *dst) {
  return opus_dred_process(st, src, dst);
}

/* Audio rebuilt from `dred`, `dred_offset` samples before the packet's own. */
EXPORT(tg_decoder_dred_decode_float) int tg_decoder_dred_decode_float(OpusDecoder *st, const OpusDRED *dred, int dred_offset, float *pcm, int frame_size) {
  return opus_decoder_dred_decode_float(st, dred, dred_offset, pcm, frame_size);
}

EXPORT(tg_malloc) void *tg_malloc(size_t size) {
  return malloc(size);
}

EXPORT(tg_free) void tg_free(void *pointer) {
  free(pointer);
}
