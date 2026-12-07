# Known issues

Problems that are known but not fixed yet. Each entry says what happens, how to reproduce it and what has been considered
as a fix. Remove an entry when the problem is fixed.

## Writing large data runs out of memory

**Status:** open, found on 2026-12-01 while reviewing the C++ implementation (protobuf-cpp), which rejects data of
2 GiB or more with an exception. Decided on 2026-12-03: no fix for now, because usual recordings are far smaller than
the sizes at which it fails.

### What happens

`DataPb.toBinary`, and with it `PcoreFile.writePcoreBinary`, needs far more memory than the data it writes. With a few
hundred MiB of values in one sensor it fails:

- **Double values:** Node.js stops with `FATAL ERROR: … JavaScript heap out of memory`. This is not an exception: it
  cannot be caught, the process ends.
- **Integer values:** a `RangeError: Invalid array length` is thrown. It can be caught, but it is neither of the two
  exceptions of this library.

Measured with one electrocardiogram sensor, Node.js 24.22.2 on macOS (arm64, 32 GB RAM), `@protobuf-ts/runtime` 2.11.1,
default heap limit of 4288 MiB:

| Values in the sensor   | Size of the values | Result                                                                      |
|------------------------|--------------------|-----------------------------------------------------------------------------|
| 17 million doubles     | 130 MiB            | written                                                                     |
| 40 million doubles     | 305 MiB            | fatal out of memory; written with `node --max-old-space-size=16000`         |
| 100 million doubles    | 762 MiB            | fatal out of memory, also with `--max-old-space-size=16000`                 |
| 40 million integers    | 74 MiB written     | written                                                                     |
| 100 million integers   | –                  | `RangeError: Invalid array length`, also with `--max-old-space-size=16000`  |

For integer values the limit depends on the number of bytes they take when written, not on their number: 100 million
integers that take one byte each are written (100 MB).

Such sizes are reachable with long recordings in one file: 40 million values are, for example, an ECG at 250 Hz over
less than two days. Usual recordings are far smaller and not affected.

Reading has its own memory need, which is described in the README section "Data from sources you do not control"
together with the option `maxSizeInBytes`. Not checked yet: where `Converter.convertToJson` fails (a JavaScript string
can hold at most about 512 MiB, `buffer.constants.MAX_STRING_LENGTH`).

### Cause

The binary writer of protobuf-ts (`node_modules/@protobuf-ts/runtime/build/commonjs/binary-writer.js`) does not write
into one growing byte buffer:

- `double(value)` creates a new `Uint8Array(8)` and a `DataView` for every single value and appends it to a list of
  chunks (`raw(chunk)`). Every double therefore costs a few objects on the JavaScript heap instead of 8 bytes.
- Varints, e.g. the `sint64` integer values, are collected as one JavaScript array element per byte (`this.buf.push`);
  a packed field larger than the longest possible JavaScript array throws the `RangeError`.
- `finish()` only then copies all chunks into one `Uint8Array`.

### Reproduction

Run in the root of this repository after `npm install` (it builds `dist/`). The script calls `DataPb.toBinary` directly,
where the memory runs out; `PcoreFile.writePcoreBinary` calls it too, after decompressing and compressing the data
(writing rule of the specification), which needs further memory for the decompressed values. (Writing to `/dev/null` with
`writePcoreBinary` does not work: it creates its temporary file next to the target, and `/dev` is not writable.)

```js
// node reproduce.js 40000000
const { DataPb } = require("./dist/index.js")
const n = Number(process.argv[2])
const dataPb = DataPb.create({
  compressedTimestampsContainer: { firstUnixTimestampMs: 0, sectionsSizes: [n], innerSectionsDurationsMs: [1], outerSectionsDurationsMs: [0] },
  sensors: [{
    values: { oneofKind: "doubleValuesContainer", doubleValuesContainer: { values: new Array(n).fill(1.5) } },
    type: { oneofKind: "electrocardiogram", electrocardiogram: { channel: 1 } }
  }]
})
const bytes = DataPb.toBinary(dataPb)
console.log(`written: ${bytes.length} bytes`)
```

For integer values, use `oneofKind: "intValuesContainer", intValuesContainer: { values: new Array(n).fill(1) }`.
With a smaller heap the limit is reached with less data, e.g. `node --max-old-space-size=512 reproduce.js 4000000`
ends with the fatal out of memory error, while 2 million doubles are still written.

### Ideas for a fix

- **Pass another writer to protobuf-ts** (tried on 2026-12-01, the smallest fix):
  `DataPb.toBinary(dataPb, { writerFactory: () => new BinaryWriter() })` with the `BinaryWriter` of `@bufbuild/protobuf`
  2.17.0 (protobuf-es, the successor of protobuf-ts), which writes into one growing buffer. It has the same methods,
  gave the same bytes for data with all sensor types and metadata, and wrote 20 million doubles with a heap of 512 MiB.
  It needs `@bufbuild/protobuf` as a further dependency, but no change of the generated code or of the interface. An own
  subclass of the `BinaryWriter` of protobuf-ts would do the same without the dependency.
- Fail early and catchably: estimate the size before `toBinary` and throw an `InvalidDataException`, as the C++
  implementation does for data of 2 GiB or more, so that a server process does not end.
- A newer version of protobuf-ts does not help: 2.11.1 is the latest version (checked on 2026-12-01, published in June
  2025).
- Switching the whole library to protobuf-es does not help either: it reads 64-bit integers as `bigint`, which needed
  about three times the memory when reading integer values (measured: 102 MiB instead of 34 MiB for 3 million values),
  and it changes the interface.

A fix is a behaviour without a spec counterpart (the JSON test files of the spec cannot hold data of this size), so it is
covered by tests of this library only.
