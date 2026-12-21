// Regression test for finding 20. The download size shown beside each precision
// used to be a hardcoded snapshot — a Record of MB figures typed into the
// module — so a model re-export left the page advertising a number that no
// longer matched the hub. The size is now read off the file list the hub
// reports for the two files transformers.js downloads for that precision, so
// the figure follows a re-export without an edit here.

import { test } from "node:test";
import assert from "node:assert/strict";
import { sizes_from_files } from "../../src/page/models.ts";

test("a precision's size is what the hub lists for its two files", () => {
  const files = [
    { path: "onnx/encoder_model.onnx", size: 352_800_000 },
    { path: "onnx/decoder_model.onnx", size: 614_900_000 },
    { path: "onnx/encoder_model_uint8.onnx", size: 92_200_000 },
    { path: "onnx/decoder_model_uint8.onnx", size: 315_100_000 },
  ];
  const sizes = sizes_from_files(files, ["fp32", "uint8"]);
  assert.equal(sizes.fp32, 968); // 352.8 + 614.9, rounded to whole MB
  assert.equal(sizes.uint8, 407); // 92.2 + 315.1, rounded to whole MB
});

test("the suffixed name is only built for a precision the hub does not default to", () => {
  // fp32 is the default and so has no suffix; every other precision names its
  // files `_<dtype>`. A precision the hub has no files for weighs nothing.
  const sizes = sizes_from_files([], ["fp32", "fp16"]);
  assert.equal(sizes.fp32, 0);
  assert.equal(sizes.fp16, 0);
});
