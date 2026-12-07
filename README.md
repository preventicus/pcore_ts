# Pcore TypeScript Library

This TypeScript library provides functionality to read, write, convert, compress, and decompress biomedical time series data in the **Pcore** format. It includes support for working with protobuf-based binary data and a JSON representation of both compressed and decompressed data.

---

## Features

- Read/write `.pcore` binary files (protobuf)
- Read/write `.json` files in compressed or decompressed format
- Compression and decompression of:
    - Timestamps
    - Sensor data (integer and double values)
    - Metadata
- Conversion between compressed protobuf format and human-readable JSON
- Error handling with meaningful exceptions

---

## Public API

All of the following are exported from the package root (`src/index.ts`).

| Export                                               | Responsibility                                                         |
|------------------------------------------------------|------------------------------------------------------------------------|
| `Data`, `UnixTimestamp(s)`, `SectionIdx(s)`          | Decompressed data model                                                |
| `DataBuilder`, `MetadataBuilder`, `SensorBuilder`    | Fluent builders for creating valid decompressed data                   |
| `DataCompressor`                                     | Compresses metadata, timestamps and sensors into protobuf data         |
| `DataDecompressor`                                   | Decompresses protobuf data into the decompressed data model            |
| `PcoreFile`                                          | Reading/writing binary `.pcore` and JSON files                         |
| `Converter`, `DataForm`                              | Converts between protobuf data and compressed or decompressed JSON     |
| `Inspector`                                          | Reads properties of protobuf data without decompressing it, validation |
| `DataPb`, `Sensor`, `Metadata`, `Color`, …           | Protobuf types generated from the Pcore definition                     |
| `InvalidDataException`, `WrongValueException`        | Thrown when data violates the Pcore validation rules (structure / value range) |
| `UnsupportedVersionException`                        | Thrown when data needs a newer version of this library, see [Versions of the data](#versions-of-the-data) |

### 64-bit integers

The library implements Pcore version 2.3.0. Unix timestamps and integer sensor values are 64-bit integers in Pcore,
but are represented as JavaScript `number`. Therefore they must be safe integers (between `Number.MIN_SAFE_INTEGER`
and `Number.MAX_SAFE_INTEGER`, i.e. ±(2^53 − 1)); this also applies to the differences between consecutive integer values.
Data that violates this is rejected with a `WrongValueException` when compressing, decompressing or reading a `.pcore` file.

For the same reason the unsigned integers of the compressed timestamps (first unix timestamp, sections sizes, inner and outer
section durations) are checked when decompressing: JavaScript `number` also holds negative values and fractions,
which are rejected with a `WrongValueException`. The same applies in both directions to the integer fields of the metadata and
the sensor types: channel, wavelength, accelerometer type, timezone offset and version numbers.

---

### Validation

Data is validated wherever it enters or leaves the library: `PcoreFile.readPcoreBinary`, `PcoreFile.decodePcoreBinary`,
`PcoreFile.writePcoreBinary`, `Converter.convertFromJson`, `Converter.convertToJson`, `DataCompressor.compress` and
`DataDecompressor.decompress` throw an `InvalidDataException` or a `WrongValueException` for invalid data, and an
`UnsupportedVersionException` for data of a version that this library does not support (see
[Versions of the data](#versions-of-the-data)). The `get...`
methods of the `Inspector` therefore do not validate again. For a protobuf object that was built by hand, call `Inspector.validateCompressed` before inspecting it.

To examine a `.pcore` file that the validation rejects, switch the validation off explicitly. The file is then only
decoded; a file that cannot be decoded at all is still rejected with an `InvalidDataException`:

```
const dataPb = PcoreFile.readPcoreBinary("rejected.pcore", { validate: false })
```

Exception messages do not quote values of the data (e.g. a device id or a wrong timezone offset), since messages often end
up in logs; a message about malformed JSON names the field instead. Errors of the file system, which are passed on
unchanged, contain the path of the file.

### Versions of the data

Data carries two versions of the Pcore specification in its metadata: `pcoreVersion`, the version that the writing
implementation implements, and `minReaderVersion`, the oldest version whose implementations read the data correctly.
The library checks them before all other rules (the version rule of the specification) and throws an
`UnsupportedVersionException` if it does not support the data. The data itself may be valid then: the remedy is a
newer version of this library, not repairing the data.

- **Compressing.** `DataCompressor.compress` always writes the versions of this library, whatever the input contained:
  `pcoreVersion` 2.3.0 and `minReaderVersion` 2.1.0. Implementations of Pcore 2.1 therefore still read what this library
  writes. The `MetadataBuilder` sets the same versions.
- **Reading.** Data is read if its `minReaderVersion` has the same major version as this library and not a higher minor
  version; the patch number is not compared. If there is no `minReaderVersion`, as in all data written before Pcore 2.2.0,
  the `pcoreVersion` takes its place. Data without version and data of version 0.0.0 counts as data of version 2.0.0.
  This holds for binary files and for compressed JSON.
- **Decompressing.** `DataDecompressor.decompress` passes the versions of the data on unchanged; a version that is not
  set stays not set. This is how the library notices data of a newer version when it is asked to compress it again.
- **Saving again.** Data whose `pcoreVersion` is newer than this library is not compressed, also if it could be read:
  the library may have ignored parts that it does not know. Such data can be read and shown, but only a newer version
  of the library saves it again. Data of an older version is saved as data of version 2.3.0 and must then satisfy all
  current rules for compressing.

For this library, which implements Pcore 2.3.0, this means:

| `pcoreVersion` | `minReaderVersion` | read and show as JSON | compress |
|---|---|---|---|
| not set, 0.0.0, 2.0.0 or 2.1.0 | not set | yes | yes |
| 2.3.5 | 2.1.0 | yes | yes |
| 2.4.0 | 2.3.0 | yes | no |
| 2.4.0 | 2.4.0 or not set | no | no |
| 3.0.0 or 1.9.9 | not set | no | no |

A file that is rejected because of its version can still be examined with `{ validate: false }`, see
[Validation](#validation). Data that was read this way can be shown, also as JSON with `DataPb.toJsonString`, but it
is not decompressed, converted or written by the library.

### Writing files

The binary `.pcore` file is the only exchange format of Pcore, and only data that an implementation has compressed
itself is written in it. The library cannot tell from a `DataPb` object where it comes from, so
`PcoreFile.writePcoreBinary` decompresses and compresses the data before writing it, with all rules:

- Data from `DataCompressor.compress` is written as it is.
- Data of an older version, e.g. read from a file, is saved as data of version 2.3.0. A file that was written before the
  `channel` fields existed needs unique sensor identifications before it can be saved.
- Data of a newer version is rejected with an `UnsupportedVersionException`.
- Compressed data that was changed, e.g. compressed JSON edited by hand, must satisfy the rules for compressing.

`PcoreFile.encodePcoreBinary` does the same and returns the bytes instead of writing a file, for content that is written
through another API. Do not give out compressed data with `DataPb.toBinary` directly. To copy a file unchanged, copy
its bytes.

```
PcoreFile.writePcoreBinary(dataPb, "data.pcore")
const bytes = PcoreFile.encodePcoreBinary(dataPb) // bytes: Uint8Array
```

Only for test files, e.g. deliberately invalid ones to test a reader, `PcoreFile.writeTestFileWithoutChecks` writes a
`DataPb` object as it is, without any rule and without setting the versions. Such files are test data, not Pcore data:
never use it as the way to save.

`PcoreFile.writePcoreBinary`, `PcoreFile.writeTestFileWithoutChecks` and `PcoreFile.writePcoreJson` replace a file as a
whole: the content goes into a new file next to it, which then takes the place of the old one. If writing fails, e.g. because the disk is full, the old file stays
as it was. The directory must be writable. A new file can only be read and written by its owner (permissions `0o600`),
since it holds health data. To share it with other users, change its permissions after writing; an existing file keeps
its permissions when it is written again.

### Reading from bytes

`PcoreFile.readPcoreBinary` reads a local file with `node:fs`. For the content of a `.pcore` file that comes from
somewhere else, e.g. over the network or through another file system API, use `PcoreFile.decodePcoreBinary`. It does the
same checks and takes the same options:

```
const dataPb = PcoreFile.decodePcoreBinary(bytes) // bytes: Uint8Array, e.g. a Buffer
```

Do not decode such content with `DataPb.fromBinary` directly: it does not check that the 64-bit integers are safe
integers, and it reads some unsigned values close to 2^64 as small negative numbers without any error.

---

### Data from sources you do not control

Decoding and decompressing can need about 35 times the size of the data in memory: a valid file in which every value takes
one byte becomes a JavaScript number of eight bytes and more per value. A file of 48 MiB, for example, needs about 1.6 GiB,
and Node.js may end the process when its memory runs out. Usual recordings are far smaller (about 500 KB). If you read files
or JSON from sources you do not control, e.g. uploads to a service, limit their size, so that a crafted file cannot exhaust
the memory:

```
const dataPb = PcoreFile.readPcoreBinary(path, { maxSizeInBytes: 50_000_000 }) // at most 50 MB
const bytesPb = PcoreFile.decodePcoreBinary(bytes, { maxSizeInBytes: 50_000_000 })
const json = PcoreFile.readPcoreJson(path, { maxSizeInBytes: 50_000_000 })
const jsonPb = Converter.convertFromJson(json, { maxSizeInBytes: 50_000_000 })
```

Larger input is rejected with an `InvalidDataException` before it is read or parsed. Without the option there is no limit
of this library. Best reject large uploads already when receiving them.

## Installation

Node.js 24 or newer is required.

### Using the library in another project

The package is called `@preventicus/pcore`. It is not published in a package registry; install it directly from
this git repository. npm then compiles the library on its own (script `prepare`):

```
npm install git+ssh://git@github.com/preventicus/pcore_ts.git#v2.4.0
```

Use the tag of a release, see [Versioning](#versioning). Without `#...` npm takes the current state of the default
branch, which is not a release.

Afterwards import from the package name; the type definitions are included:

```
import { DataBuilder, DataCompressor, PcoreFile, SensorBuilder } from "@preventicus/pcore"

const sensor = new SensorBuilder().withIntValues([5, 7]).withElectrocardiogramChannel(1).build()
const data = new DataBuilder().withTimestamps([1000, 1010]).withSensor(sensor).build()
PcoreFile.writePcoreBinary(DataCompressor.compress(data), "output.pcore")
```

Only the compiled library (`dist/`) is part of the installed package, not the sources, tests and examples.

### Working on the library

Clone this repository and install the dependencies with `npm install`; this also compiles the library into `dist/`.
`npm test` runs the tests and `npm run lint` the linter.
The same checks, together with the type check and a test build of the package, run on GitHub for every pull request
and every push to `main` (`.github/workflows/checks.yml`).

The protobuf code in `src/generated/pcore/` is part of the repository. `npm run generate:proto` is only needed after
changing `.pcore-version`: it fetches the Pcore definition from GitHub and replaces the generated code.

---

## Usage Examples

Convert .pcore file to decompressed JSON
```
import { PcoreFile, Converter, DataForm } from "@preventicus/pcore"

const dataPb = PcoreFile.readPcoreBinary("input.pcore")
const json = Converter.convertToJson(dataPb, DataForm.Decompressed)
PcoreFile.writePcoreJson(json, "output.json")
```

Convert decompressed JSON back to .pcore
```
const json = PcoreFile.readPcoreJson("output.json")
const dataPb = Converter.convertFromJson(json)
PcoreFile.writePcoreBinary(dataPb, "output.pcore")
```

### JSON forms

`Converter.convertToJson` writes one of two forms, and `Converter.convertFromJson` reads both.

JSON is not an exchange format of Pcore: it is meant for viewing data, for debugging and for tests. Data is stored and
passed between systems only as binary `.pcore` files, and nobody should rely on the JSON of one implementation or
version being read by another. JSON can be the source of a `.pcore` file, e.g. test data edited by hand:
`PcoreFile.writePcoreBinary(Converter.convertFromJson(json), path)` saves it with all rules for compressing and with the
versions of this library. JSON that was shown from data of a newer version may lack what this library does not know;
it is for viewing only and is rejected when it is saved.

**`DataForm.Compressed`** is the compressed data in the [protobuf JSON format](https://protobuf.dev/programming-guides/json/),
as the protobuf libraries write and read it with the Pcore proto file, e.g. `json_format.Parse` in Python, so it does not
depend on one library.
A sensor holds its values container and its sensor type directly, enum values are written by name,
64-bit integers as strings, and fields with their default value (e.g. `"channel": 0`) are omitted:

```json
{
  "metadata": { "pcoreVersion": { "major": 2, "minor": 3 }, "minReaderVersion": { "major": 2, "minor": 1 } },
  "compressedTimestampsContainer": {
    "firstUnixTimestampMs": "1000",
    "outerSectionsDurationsMs": [0],
    "innerSectionsDurationsMs": [10],
    "sectionsSizes": [2]
  },
  "sensors": [
    { "intValuesContainer": { "values": ["5", "2"] }, "electrocardiogram": { "channel": 1 } },
    { "doubleValuesContainer": { "values": [0.5, 0.7] }, "photoplethysmograph": { "color": "COLOR_GREEN" } }
  ]
}
```

When reading, the alternatives that protobuf JSON allows are accepted as well: numbers instead of strings for 64-bit integers,
numbers instead of names for enum values, and the field names of the proto file (`compressed_timestamps_container`).
Fields that this library does not know are ignored; the version rule alone decides whether the data may be read.

**`DataForm.Decompressed`** is a human-readable form of this library with the decompressed timestamps and values.
It is not a protobuf JSON format:

```json
{
  "metadata": { "timezoneOffsetMin": 0, "pcoreVersion": { "major": 2, "minor": 3, "patch": 0 }, "minReaderVersion": { "major": 2, "minor": 1, "patch": 0 } },
  "timestamps": [1000, 1010],
  "sensors": [
    { "valuesType": "intValuesContainer", "values": [5, 7], "electrocardiogram": { "channel": 1 } },
    { "valuesType": "doubleValuesContainer", "values": [0.5, 0.7], "photoplethysmograph": { "color": "GREEN", "channel": 0 } }
  ]
}
```

For more examples see the `src/example` folder.

---

## Testing

For testing run the `test` script.

---

## Versioning

Releases are git tags of the form `vMAJOR.MINOR.PATCH`, equal to `version` in `package.json`.

| Part | Meaning |
|---|---|
| MAJOR | The generation of the Pcore format that the library implements: `2` for pcore2. pcore1 is outdated and not supported. |
| MINOR | A new feature or a changed interface of the library, also for a new minor version of the Pcore specification. |
| PATCH | A fix of the library. |

Only the major version is tied to the Pcore specification, so the library version and the version of the specification
are counted independently:

| Library | Pcore specification |
|---|---|
| 2.4.0 | 2.3.0 |
| 2.3.0 | 2.1.0 |
| 2.2.0 | 2.1.0 |
| 2.1.0 | 2.1.0 |

The version of the specification that a checkout implements is also stated in `.pcore-version`, in the section
[64-bit integers](#64-bit-integers) and in the metadata of every compressed payload (`pcoreVersion`).

Unlike strict semantic versioning, a change that breaks existing code raises the minor version within the same Pcore
generation, and its release notes say so. The package is installed from git tags only, so a user always names a
release explicitly and never receives a newer version automatically.

---

## Known issues

Known problems that are not fixed yet are described in [docs/known-issues.md](docs/known-issues.md), currently:

- Writing large data runs out of memory: from a few hundred MiB of values in one sensor, `PcoreFile.writePcoreBinary` ends
  the Node.js process (double values) or throws a `RangeError` (integer values). Usual recordings are far smaller and not
  affected.

---

## License 

Copyright © 2025 PREVENTICUS GmbH

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice,
   this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its contributors
   may be used to endorse or promote products derived from this software without
   specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

---
