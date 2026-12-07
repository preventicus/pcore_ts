/*

Created by Steve Merschel 2025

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

*/

import * as fs from "fs"
import * as os from "os"
import * as nodePath from "path"
import { BinaryWriter, WireType } from "@protobuf-ts/runtime"
import { AccelerometerType, Color, DataPb } from "@/ProtobufDefinitions"
import { Converter, DataBuilder, DataCompressor, DataDecompressor, DataForm, File, InvalidDataException, PcoreFile, SensorBuilder, UnsupportedVersionException, WrongValueException } from "@/index"
import { MinReaderVersion, PcoreVersion } from "@generated/pcoreVersion"
import { buildNormalData } from "@tests/helpers/normalData"

describe("PcoreFileTest", () => {
  // every run writes its files into a fresh directory, so no file of an earlier run can make a test pass
  let directory: string

  beforeAll(() => {
    directory = fs.mkdtempSync(nodePath.join(os.tmpdir(), "pcore-file-test-"))
  })

  afterAll(() => {
    fs.rmSync(directory, { recursive: true, force: true })
  })

  test("DeprecatedFileNameTest", () => {
    // the former class name stays available for existing users
    expect(File).toBe(PcoreFile)
  })

  test("PcoreEmptyDataTest", () => {
    // empty data is not valid since Pcore 2.1.0 and is not written
    const path = nodePath.join(directory, "emptyTest.pcore")
    expect(() => PcoreFile.writePcoreBinary(DataPb.create(), path)).toThrow(InvalidDataException)
    expect(fs.existsSync(path)).toBe(false)
  })

  test("PcoreReadEmptyFileTest", () => {
    // an empty file decodes to empty data, which is not valid since Pcore 2.1.0 and is rejected when reading
    const path = nodePath.join(directory, "emptyFileTest.pcore")
    fs.writeFileSync(path, "")

    expect(() => PcoreFile.readPcoreBinary(path)).toThrow(InvalidDataException)
  })

  test("PcoreReadInvalidDataTest", () => {
    // a file that can be decoded but holds invalid data is rejected when reading, so that data from a file
    // is always valid for the Inspector; the files are written without PcoreFile.writePcoreBinary, which would reject them
    const sensor = new SensorBuilder().withIntValues([7, 8, 9]).withElectrocardiogramChannel(1).build()
    const validDataPb = DataCompressor.compress(new DataBuilder().withTimestamps([1, 2, 3]).withSensor(sensor).build())

    const inconsistentPath = nodePath.join(directory, "inconsistentTest.pcore")
    const inconsistentDataPb = structuredClone(validDataPb)
    inconsistentDataPb.compressedTimestampsContainer!.innerSectionsDurationsMs = [1, 1]
    fs.writeFileSync(inconsistentPath, DataPb.toBinary(inconsistentDataPb))

    const wrongValuePath = nodePath.join(directory, "wrongValueTest.pcore")
    const wrongValueDataPb = structuredClone(validDataPb)
    wrongValueDataPb.metadata!.timezoneOffsetMin = 900
    fs.writeFileSync(wrongValuePath, DataPb.toBinary(wrongValueDataPb))

    expect(() => PcoreFile.readPcoreBinary(inconsistentPath)).toThrow(InvalidDataException)
    expect(() => PcoreFile.readPcoreBinary(wrongValuePath)).toThrow(WrongValueException)
  })

  test("PcoreReadWithoutValidationTest", () => {
    // a file that the validation rejects can still be read for examining it, if the validation is switched off explicitly
    const sensor = new SensorBuilder().withIntValues([7, 8, 9]).withElectrocardiogramChannel(1).build()
    const invalidDataPb = DataCompressor.compress(new DataBuilder().withTimestamps([1, 2, 3]).withSensor(sensor).build())
    invalidDataPb.metadata!.timezoneOffsetMin = 900
    const invalidPath = nodePath.join(directory, "withoutValidationTest.pcore")
    fs.writeFileSync(invalidPath, DataPb.toBinary(invalidDataPb))
    const truncatedPath = nodePath.join(directory, "withoutValidationTruncatedTest.pcore")
    fs.writeFileSync(truncatedPath, DataPb.toBinary(invalidDataPb).subarray(0, 10))

    // validating is the default, also for an options object without the field
    expect(() => PcoreFile.readPcoreBinary(invalidPath)).toThrow(WrongValueException)
    expect(() => PcoreFile.readPcoreBinary(invalidPath, {})).toThrow(WrongValueException)
    expect(() => PcoreFile.readPcoreBinary(invalidPath, { validate: true })).toThrow(WrongValueException)

    const dataPbRead = PcoreFile.readPcoreBinary(invalidPath, { validate: false })
    expect(dataPbRead).toEqual(invalidDataPb)
    expect(dataPbRead.metadata!.timezoneOffsetMin).toBe(900)
    // the data stays invalid for everything that validates
    expect(() => DataDecompressor.decompress(dataPbRead)).toThrow(WrongValueException)

    // a file that cannot be decoded is rejected in any case
    expect(() => PcoreFile.readPcoreBinary(truncatedPath, { validate: false })).toThrow(InvalidDataException)
  })

  test("PcoreUnsupportedVersionTest", () => {
    // no spec counterpart, the spec does not cover file handling: a file that needs a newer implementation is reported
    // as such when reading, and it can still be read for examining it
    const sensor = new SensorBuilder().withIntValues([7, 8, 9]).withElectrocardiogramChannel(1).build()
    const newerDataPb = DataCompressor.compress(new DataBuilder().withTimestamps([1, 2, 3]).withSensor(sensor).build())
    const newerVersion = { major: PcoreVersion.major, minor: PcoreVersion.minor + 1, patch: 0 }
    newerDataPb.metadata!.pcoreVersion = newerVersion
    newerDataPb.metadata!.minReaderVersion = newerVersion
    const raw = DataPb.toBinary(newerDataPb)
    const path = nodePath.join(directory, "unsupportedVersionTest.pcore")
    fs.writeFileSync(path, raw)

    expect(() => PcoreFile.readPcoreBinary(path)).toThrow(UnsupportedVersionException)
    expect(() => PcoreFile.decodePcoreBinary(raw)).toThrow(UnsupportedVersionException)
    expect(PcoreFile.readPcoreBinary(path, { validate: false }).metadata!.minReaderVersion).toEqual(newerVersion)
    // such data is not written either
    expect(() => PcoreFile.writePcoreBinary(newerDataPb, nodePath.join(directory, "unsupportedVersionWriteTest.pcore"))).toThrow(UnsupportedVersionException)

    // newer data that names a supported minimum reader version is read, but cannot be saved again as data of this version
    newerDataPb.metadata!.minReaderVersion = { major: PcoreVersion.major, minor: PcoreVersion.minor, patch: 0 }
    fs.writeFileSync(path, DataPb.toBinary(newerDataPb))
    const dataPbRead = PcoreFile.readPcoreBinary(path)
    expect(dataPbRead.metadata!.pcoreVersion).toEqual(newerVersion)
    expect(() => DataCompressor.compress(DataDecompressor.decompress(dataPbRead))).toThrow(UnsupportedVersionException)
  })

  test("PcoreZeroMinReaderVersionTest", () => {
    // no spec counterpart for the JSON forms (the file test ZeroMinReaderVersionTest covers reading the file): a
    // min_reader_version that is set to 0.0.0 is set, and JSON keeps that, although all of its numbers have the default value
    const sensor = new SensorBuilder().withIntValues([7, 8, 9]).withElectrocardiogramChannel(1).build()
    const dataPb = DataCompressor.compress(new DataBuilder().withTimestamps([1, 2, 3]).withSensor(sensor).build())
    dataPb.metadata!.pcoreVersion = { major: PcoreVersion.major, minor: PcoreVersion.minor + 1, patch: 0 }
    dataPb.metadata!.minReaderVersion = { major: 0, minor: 0, patch: 0 }
    const path = nodePath.join(directory, "zeroMinReaderVersionTest.pcore")
    PcoreFile.writeTestFileWithoutChecks(dataPb, path)

    expect(PcoreFile.readPcoreBinary(path).metadata!.minReaderVersion).toEqual({ major: 0, minor: 0, patch: 0 })
    // the protobuf JSON format writes it as an empty object
    const compressedJson = Converter.convertToJson(dataPb, DataForm.Compressed)
    expect(JSON.parse(compressedJson).metadata.minReaderVersion).toEqual({})
    expect(Converter.convertFromJson(compressedJson)).toEqual(dataPb)
    expect(JSON.parse(Converter.convertToJson(dataPb, DataForm.Decompressed)).metadata.minReaderVersion).toEqual({ major: 0, minor: 0, patch: 0 })
  })

  test("PcoreWriteOwnDataOnlyTest", () => {
    // no spec counterpart, the rule for writing has no test cases: only data that this library has compressed itself is
    // written. An object does not tell whether that is the case, so writing decompresses and compresses the data
    const ownVersions = { pcoreVersion: PcoreVersion, minReaderVersion: MinReaderVersion }
    const sensor = new SensorBuilder().withIntValues([7, 8, 9]).withElectrocardiogramChannel(1).build()
    const compress = () => DataCompressor.compress(new DataBuilder().withTimestamps([1, 2, 3]).withSensor(sensor).build())
    const path = nodePath.join(directory, "writeOwnDataOnlyTest.pcore")

    // data that this library has compressed is written as it is
    const dataPb = compress()
    PcoreFile.writePcoreBinary(dataPb, path)
    expect(PcoreFile.readPcoreBinary(path)).toEqual(dataPb)
    expect(fs.readFileSync(path).equals(PcoreFile.encodePcoreBinary(dataPb))).toBe(true)
    expect(PcoreFile.decodePcoreBinary(PcoreFile.encodePcoreBinary(dataPb))).toEqual(dataPb)

    // data of an older version and data without versions is saved as data of the implemented version
    const olderDataPb = compress()
    olderDataPb.metadata!.pcoreVersion = { major: 2, minor: 1, patch: 0 }
    olderDataPb.metadata!.minReaderVersion = undefined
    PcoreFile.writePcoreBinary(olderDataPb, path)
    expect(PcoreFile.readPcoreBinary(path).metadata).toMatchObject(ownVersions)
    const dataPbWithoutMetadata = compress()
    dataPbWithoutMetadata.metadata = undefined
    expect(PcoreFile.decodePcoreBinary(PcoreFile.encodePcoreBinary(dataPbWithoutMetadata)).metadata).toMatchObject(ownVersions)
    // the given object is not changed
    expect(olderDataPb.metadata!.pcoreVersion).toEqual({ major: 2, minor: 1, patch: 0 })

    // compressed data that was changed must satisfy the rules for compressing: here two sensors with the same identification
    const changedDataPb = compress()
    changedDataPb.sensors.push(structuredClone(changedDataPb.sensors[0]))
    expect(() => DataDecompressor.decompress(changedDataPb)).not.toThrow()
    expect(() => PcoreFile.writePcoreBinary(changedDataPb, path)).toThrow(InvalidDataException)
    expect(() => PcoreFile.encodePcoreBinary(changedDataPb)).toThrow(InvalidDataException)
    // the file of the last successful write is still there
    expect(PcoreFile.readPcoreBinary(path).sensors.length).toBe(1)

    // a file of the specification that was written before the channel fields existed can be read, but it is not saved
    // again before its sensors have unique identifications
    const legacyDataPb = PcoreFile.readPcoreBinary(nodePath.join(__dirname, "../../spec/files/legacy-sensors-without-channels.pcore"))
    expect(() => PcoreFile.writePcoreBinary(legacyDataPb, path)).toThrow(InvalidDataException)

    // data of a newer version that could be read is not saved
    const newerDataPb = compress()
    newerDataPb.metadata!.pcoreVersion = { major: PcoreVersion.major, minor: PcoreVersion.minor + 1, patch: 0 }
    expect(() => DataDecompressor.decompress(newerDataPb)).not.toThrow()
    expect(() => PcoreFile.writePcoreBinary(newerDataPb, path)).toThrow(UnsupportedVersionException)
    expect(() => PcoreFile.encodePcoreBinary(newerDataPb)).toThrow(UnsupportedVersionException)
  })

  test("PcoreWriteTestFileWithoutChecksTest", () => {
    // no spec counterpart: test files, e.g. deliberately invalid ones, are written as they are, without any rule and
    // without setting the versions
    const sensor = new SensorBuilder().withIntValues([7, 8, 9]).withElectrocardiogramChannel(1).build()
    const invalidDataPb = DataCompressor.compress(new DataBuilder().withTimestamps([1, 2, 3]).withSensor(sensor).build())
    invalidDataPb.metadata!.timezoneOffsetMin = 900
    invalidDataPb.metadata!.pcoreVersion = { major: 3, minor: 0, patch: 0 }
    invalidDataPb.metadata!.minReaderVersion = undefined
    invalidDataPb.compressedTimestampsContainer!.sectionsSizes = [7]
    const path = nodePath.join(directory, "testFileWithoutChecksTest.pcore")

    expect(() => PcoreFile.writePcoreBinary(invalidDataPb, path)).toThrow(UnsupportedVersionException)
    PcoreFile.writeTestFileWithoutChecks(invalidDataPb, path)
    expect(fs.readFileSync(path).equals(Buffer.from(DataPb.toBinary(invalidDataPb)))).toBe(true)
    expect(PcoreFile.readPcoreBinary(path, { validate: false })).toEqual(invalidDataPb)
    expect(() => PcoreFile.readPcoreBinary(path)).toThrow(UnsupportedVersionException)
    // a new file can only be read and written by its owner, like every file of this library
    expect(fs.statSync(path).mode & 0o777).toBe(0o600)

    // data that cannot be encoded at all is reported without quoting its values
    invalidDataPb.compressedTimestampsContainer!.sectionsSizes = [-4711]
    expect(() => PcoreFile.writeTestFileWithoutChecks(invalidDataPb, path)).toThrow(InvalidDataException)
    expect(() => PcoreFile.writeTestFileWithoutChecks(invalidDataPb, path)).not.toThrow(/4711/)
  })

  test("PcoreMinimalDataTest", () => {
    // empty data cannot be compressed since Pcore 2.1.0, so the smallest valid data has one timestamp and one sensor
    const path = nodePath.join(directory, "minimalTest.pcore")
    const sensor = new SensorBuilder().withIntValues([7]).withElectrocardiogramChannel(1).build()
    const data = new DataBuilder().withTimestamps([1]).withSensor(sensor).build()
    const dataPbWrite = DataCompressor.compress(data)
    expect(() => PcoreFile.writePcoreBinary(dataPbWrite, path)).not.toThrow()
    expect(fs.existsSync(path)).toBe(true)
    expect(fs.statSync(path).size).toBeGreaterThan(0)

    const dataPbRead = PcoreFile.readPcoreBinary(path)

    expect(dataPbRead).toEqual(dataPbWrite)
    expect(dataPbRead.metadata!.pcoreVersion!.major).toBe(PcoreVersion.major)
    expect(dataPbRead.metadata!.pcoreVersion!.minor).toBe(PcoreVersion.minor)
    expect(dataPbRead.metadata!.pcoreVersion!.patch).toBe(PcoreVersion.patch)
  })

  test("PcoreUnsafeIntegerTest", () => {
    // JavaScript-specific: 64-bit integers outside of the safe integer range cannot be read exactly
    const path = nodePath.join(directory, "unsafeIntegerTest.pcore")
    const sensor = new SensorBuilder().withIntValues([7]).withElectrocardiogramChannel(1).build()
    const dataPbWrite = DataCompressor.compress(new DataBuilder().withTimestamps([1]).withSensor(sensor).build())
    if (dataPbWrite.sensors[0].values.oneofKind === "intValuesContainer") {
      dataPbWrite.sensors[0].values.intValuesContainer.values = [2 ** 60]
    }
    // written without PcoreFile.writePcoreBinary, which would reject the value
    fs.writeFileSync(path, DataPb.toBinary(dataPbWrite))

    expect(() => PcoreFile.readPcoreBinary(path)).toThrow(WrongValueException)
    // the library recognizes the value itself and does not depend on an error text of protobuf-ts
    expect(() => PcoreFile.readPcoreBinary(path)).toThrow("SafeIntegerReader: 64-bit integers must be safe integers")
    // the check belongs to decoding, so it does not depend on the validation
    expect(() => PcoreFile.readPcoreBinary(path, { validate: false })).toThrow(WrongValueException)

    // the first unix timestamp is the other 64-bit integer of the format
    const timestampPath = nodePath.join(directory, "unsafeTimestampTest.pcore")
    const dataPbTimestamp = DataCompressor.compress(new DataBuilder().withTimestamps([1]).withSensor(sensor).build())
    dataPbTimestamp.compressedTimestampsContainer!.firstUnixTimestampMs = 2 ** 60
    fs.writeFileSync(timestampPath, DataPb.toBinary(dataPbTimestamp))
    expect(() => PcoreFile.readPcoreBinary(timestampPath)).toThrow(WrongValueException)

    // protobuf-ts would read an unsigned value close to 2^64 as a small negative number without any error (here -100).
    // The second message part is merged into the first one when decoding, so its timestamp replaces the valid one.
    const wrappedPath = nodePath.join(directory, "wrappedTimestampTest.pcore")
    const validRaw = DataPb.toBinary(DataCompressor.compress(new DataBuilder().withTimestamps([1]).withSensor(sensor).build()))
    const wrappedTimestamp = new BinaryWriter().tag(2, WireType.LengthDelimited).fork().tag(1, WireType.Varint).uint64(BigInt("18446744073709551516")).join().finish()
    fs.writeFileSync(wrappedPath, Buffer.concat([validRaw, wrappedTimestamp]))
    expect(DataPb.fromBinary(fs.readFileSync(wrappedPath)).compressedTimestampsContainer!.firstUnixTimestampMs).toBe(-100)
    expect(() => PcoreFile.readPcoreBinary(wrappedPath, { validate: false })).toThrow(WrongValueException)
    // the SafeIntegerReader rejects it, not only the validation of the timestamp -100
    expect(() => PcoreFile.readPcoreBinary(wrappedPath)).toThrow("SafeIntegerReader: 64-bit integers must be safe integers")

    // the largest safe integer is read
    const maxPath = nodePath.join(directory, "maxSafeIntegerTest.pcore")
    const maxSensor = new SensorBuilder().withIntValues([Number.MAX_SAFE_INTEGER]).withElectrocardiogramChannel(1).build()
    fs.writeFileSync(maxPath, DataPb.toBinary(DataCompressor.compress(new DataBuilder().withTimestamps([Number.MAX_SAFE_INTEGER]).withSensor(maxSensor).build())))
    const dataPbMax = PcoreFile.readPcoreBinary(maxPath)
    expect(dataPbMax.compressedTimestampsContainer!.firstUnixTimestampMs).toBe(Number.MAX_SAFE_INTEGER)
  })

  test("PcoreTruncatedFileTest", () => {
    // no spec counterpart, the spec does not cover file handling: a file that ends too early, e.g. after an aborted download
    const path = nodePath.join(directory, "truncatedFileTest.pcore")
    const sensor = new SensorBuilder().withIntValues([7, 8, 9]).withElectrocardiogramChannel(1).build()
    const dataPbWrite = DataCompressor.compress(new DataBuilder().withTimestamps([1, 2, 3]).withSensor(sensor).build())
    const raw = DataPb.toBinary(dataPbWrite)
    fs.writeFileSync(path, raw.subarray(0, raw.length - 1))

    expect(() => PcoreFile.readPcoreBinary(path)).toThrow(InvalidDataException)
    // the message ends there: the error text of protobuf-ts is not part of it
    expect(() => PcoreFile.readPcoreBinary(path)).toThrow(/PcoreFile\.readPcoreBinary: The file cannot be decoded as Pcore data$/)
  })

  test("PcoreForeignFileTest", () => {
    // no spec counterpart, the spec does not cover file handling: a file of another format with the extension .pcore
    const path = nodePath.join(directory, "foreignFileTest.pcore")
    fs.writeFileSync(path, "this is not a Pcore file")

    expect(() => PcoreFile.readPcoreBinary(path)).toThrow(InvalidDataException)
  })

  test("PcoreMissingFileTest", () => {
    // no spec counterpart, the spec does not cover file handling: errors of the file system are passed on unchanged
    const path = nodePath.join(directory, "missingFileTest.pcore")

    expect(() => PcoreFile.readPcoreBinary(path)).toThrow(expect.objectContaining({ code: "ENOENT" }))
    expect(() => PcoreFile.readPcoreBinary(path)).not.toThrow(InvalidDataException)
  })

  describe("replacing files", () => {
    // no spec counterpart, the spec does not cover file handling: a file is replaced as a whole when it is written
    const smallDataPb = () => {
      const sensor = new SensorBuilder().withIntValues([7]).withElectrocardiogramChannel(1).build()
      return DataCompressor.compress(new DataBuilder().withTimestamps([1]).withSensor(sensor).build())
    }
    // the names of the files in the test directory that start with prefix, e.g. a file and its temporary files
    const filesStartingWith = (prefix: string) => fs.readdirSync(directory).filter(name => name.startsWith(prefix))

    afterEach(() => {
      jest.restoreAllMocks()
    })

    test("PcoreOverwriteTest", () => {
      const path = nodePath.join(directory, "overwriteTest.pcore")
      PcoreFile.writePcoreBinary(DataCompressor.compress(buildNormalData()), path)
      PcoreFile.writePcoreBinary(smallDataPb(), path)

      expect(new Uint8Array(fs.readFileSync(path))).toEqual(DataPb.toBinary(smallDataPb()))
      expect(filesStartingWith("overwriteTest.pcore")).toEqual(["overwriteTest.pcore"])
    })

    test("PcoreFailedWriteKeepsOldFileTest", () => {
      // writing fails after the content has been written, as on a full disk: the old file must stay intact
      const binaryPath = nodePath.join(directory, "failedWriteTest.pcore")
      const jsonPath = nodePath.join(directory, "failedWriteTest.json")
      PcoreFile.writePcoreBinary(smallDataPb(), binaryPath)
      PcoreFile.writePcoreJson("{\"old\": true}", jsonPath)
      // node:fs is the same module object that PcoreFile uses, so the spy replaces its fsyncSync
      const nodeFs: typeof fs = jest.requireActual("node:fs")
      jest.spyOn(nodeFs, "fsyncSync").mockImplementation(() => {
        throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" })
      })

      expect(() => PcoreFile.writePcoreBinary(DataCompressor.compress(buildNormalData()), binaryPath)).toThrow(expect.objectContaining({ code: "ENOSPC" }))
      expect(() => PcoreFile.writePcoreJson("{\"new\": true}", jsonPath)).toThrow(expect.objectContaining({ code: "ENOSPC" }))

      expect(new Uint8Array(fs.readFileSync(binaryPath))).toEqual(DataPb.toBinary(smallDataPb()))
      expect(fs.readFileSync(jsonPath, { encoding: "utf8" })).toBe("{\"old\": true}")
      expect(filesStartingWith("failedWriteTest.pcore")).toEqual(["failedWriteTest.pcore"])
      expect(filesStartingWith("failedWriteTest.json")).toEqual(["failedWriteTest.json"])
    })

    test("PcoreNewFileOnlyForOwnerTest", () => {
      // a new file holds health data, so only its owner may read and write it, also if the umask would allow more
      const binaryPath = nodePath.join(directory, "newFileTest.pcore")
      const jsonPath = nodePath.join(directory, "newFileTest.json")
      const originalUmask = process.umask(0)
      try {
        PcoreFile.writePcoreBinary(smallDataPb(), binaryPath)
        PcoreFile.writePcoreJson("{}", jsonPath)
      } finally {
        process.umask(originalUmask)
      }

      expect(fs.statSync(binaryPath).mode & 0o777).toBe(0o600)
      expect(fs.statSync(jsonPath).mode & 0o777).toBe(0o600)
    })

    test("PcoreOverwriteKeepsPermissionsTest", () => {
      // permissions that were given to a file on purpose, here read access for everybody, are kept when it is written again
      const path = nodePath.join(directory, "permissionsTest.pcore")
      PcoreFile.writePcoreBinary(smallDataPb(), path)
      fs.chmodSync(path, 0o644)

      PcoreFile.writePcoreBinary(DataCompressor.compress(buildNormalData()), path)

      expect(fs.statSync(path).mode & 0o777).toBe(0o644)
    })

    test("PcoreWriteThroughSymbolicLinkTest", () => {
      // as when writing into a symbolic link, the file it points to is replaced and the link stays
      const targetPath = nodePath.join(directory, "linkTargetTest.pcore")
      const linkPath = nodePath.join(directory, "linkTest.pcore")
      PcoreFile.writePcoreBinary(DataCompressor.compress(buildNormalData()), targetPath)
      fs.symlinkSync(targetPath, linkPath)

      PcoreFile.writePcoreBinary(smallDataPb(), linkPath)

      expect(fs.lstatSync(linkPath).isSymbolicLink()).toBe(true)
      expect(new Uint8Array(fs.readFileSync(targetPath))).toEqual(DataPb.toBinary(smallDataPb()))
    })

    test("PcoreWriteIntoMissingDirectoryTest", () => {
      // errors of the file system are passed on unchanged, and no file is left behind
      const filePath = nodePath.join(directory, "notADirectoryTest.pcore")
      PcoreFile.writePcoreBinary(smallDataPb(), filePath)

      expect(() => PcoreFile.writePcoreBinary(smallDataPb(), nodePath.join(directory, "missingDirectory", "test.pcore"))).toThrow(expect.objectContaining({ code: "ENOENT" }))
      expect(() => PcoreFile.writePcoreJson("{}", nodePath.join(filePath, "test.json"))).toThrow(expect.objectContaining({ code: "ENOTDIR" }))
      expect(filesStartingWith("notADirectoryTest.pcore")).toEqual(["notADirectoryTest.pcore"])
    })
  })

  test("PcoreMaxSizeTest", () => {
    // no spec counterpart: a reader of files from sources it does not control can limit their size; larger input is
    // rejected before it is decoded
    const sensor = new SensorBuilder().withIntValues([7, 8, 9]).withElectrocardiogramChannel(1).build()
    const dataPb = DataCompressor.compress(new DataBuilder().withTimestamps([1, 2, 3]).withSensor(sensor).build())
    const raw = DataPb.toBinary(dataPb)
    const binaryPath = nodePath.join(directory, "maxSizeTest.pcore")
    const jsonPath = nodePath.join(directory, "maxSizeTest.json")
    PcoreFile.writePcoreBinary(dataPb, binaryPath)
    PcoreFile.writePcoreJson("{\"a\": 1}", jsonPath)

    // exactly the size is accepted, one byte less is not; also without validation
    expect(PcoreFile.readPcoreBinary(binaryPath, { maxSizeInBytes: raw.length })).toEqual(dataPb)
    expect(PcoreFile.decodePcoreBinary(raw, { maxSizeInBytes: raw.length })).toEqual(dataPb)
    const message = `larger than the maximum of ${raw.length - 1} bytes given in the options`
    expect(() => PcoreFile.readPcoreBinary(binaryPath, { maxSizeInBytes: raw.length - 1 })).toThrow(InvalidDataException)
    expect(() => PcoreFile.readPcoreBinary(binaryPath, { maxSizeInBytes: raw.length - 1, validate: false })).toThrow(message)
    expect(() => PcoreFile.decodePcoreBinary(raw, { maxSizeInBytes: raw.length - 1 })).toThrow(message)

    expect(PcoreFile.readPcoreJson(jsonPath, { maxSizeInBytes: 8 })).toBe("{\"a\": 1}")
    expect(() => PcoreFile.readPcoreJson(jsonPath, { maxSizeInBytes: 7 })).toThrow("larger than the maximum of 7 bytes")
    // without the option there is no limit; errors of the file system are passed on unchanged as before
    expect(PcoreFile.readPcoreJson(jsonPath)).toBe("{\"a\": 1}")
    expect(() => PcoreFile.readPcoreJson(nodePath.join(directory, "missing.json"), { maxSizeInBytes: 7 })).toThrow(expect.objectContaining({ code: "ENOENT" }))

    // a file that has grown after its size was checked (or that reports no size, as a pipe) is checked again after reading
    const nodeFs: typeof fs = jest.requireActual("node:fs")
    jest.spyOn(nodeFs, "statSync").mockReturnValueOnce({ size: 0 } as fs.Stats)
    expect(() => PcoreFile.readPcoreJson(jsonPath, { maxSizeInBytes: 7 })).toThrow("larger than the maximum of 7 bytes")
    jest.restoreAllMocks()
  })

  test("PcoreTooManyValuesForJavaScriptTest", () => {
    // no spec counterpart, JavaScript-specific: a valid file with more values than a JavaScript array can hold is reported
    // as such and not as damaged content
    const tooManyValues = new RangeError("Invalid array length")
    jest.spyOn(DataPb, "fromBinary").mockImplementationOnce(() => {
      throw tooManyValues
    })
    expect(() => PcoreFile.decodePcoreBinary(new Uint8Array([1]))).toThrow("PcoreFile.decodePcoreBinary: The data holds more values than a JavaScript array can hold")
    jest.restoreAllMocks()
  })

  test("PcoreDecodeBinaryTest", () => {
    // no spec counterpart, the spec does not cover file handling: content that is not read from the local disk,
    // e.g. through another file system API, is decoded from bytes with the same checks as readPcoreBinary
    const sensor = new SensorBuilder().withIntValues([7, 8, 9]).withElectrocardiogramChannel(1).build()
    const dataPb = DataCompressor.compress(new DataBuilder().withTimestamps([1, 2, 3]).withSensor(sensor).build())
    const raw = DataPb.toBinary(dataPb)

    expect(PcoreFile.decodePcoreBinary(raw)).toEqual(dataPb)
    // a Buffer and a view into a larger buffer are Uint8Arrays too
    expect(PcoreFile.decodePcoreBinary(Buffer.from(raw))).toEqual(dataPb)
    const larger = new Uint8Array(raw.length + 4)
    larger.set(raw, 2)
    expect(PcoreFile.decodePcoreBinary(larger.subarray(2, 2 + raw.length))).toEqual(dataPb)
    // the same result as reading the file
    const path = nodePath.join(directory, "decodeBinaryTest.pcore")
    fs.writeFileSync(path, raw)
    expect(PcoreFile.decodePcoreBinary(fs.readFileSync(path))).toEqual(PcoreFile.readPcoreBinary(path))

    // validating is the default; it can be switched off for examining rejected data
    const invalidDataPb = structuredClone(dataPb)
    invalidDataPb.metadata!.timezoneOffsetMin = 900
    const invalidRaw = DataPb.toBinary(invalidDataPb)
    expect(() => PcoreFile.decodePcoreBinary(invalidRaw)).toThrow(WrongValueException)
    expect(() => PcoreFile.decodePcoreBinary(invalidRaw, {})).toThrow(WrongValueException)
    expect(PcoreFile.decodePcoreBinary(invalidRaw, { validate: false })).toEqual(invalidDataPb)
    expect(() => PcoreFile.decodePcoreBinary(new Uint8Array())).toThrow(InvalidDataException)

    // content that cannot be decoded is rejected in any case, with the name of this function
    expect(() => PcoreFile.decodePcoreBinary(raw.subarray(0, raw.length - 1), { validate: false })).toThrow(InvalidDataException)
    expect(() => PcoreFile.decodePcoreBinary(raw.subarray(0, raw.length - 1))).toThrow(/PcoreFile\.decodePcoreBinary: The data cannot be decoded as Pcore data$/)
    expect(() => PcoreFile.decodePcoreBinary(new TextEncoder().encode("this is not Pcore data"))).toThrow(InvalidDataException)

    // JavaScript-specific: unsafe 64-bit integers are recognized when decoding, also an unsigned value close to 2^64
    // that protobuf-ts alone would read as -100 (see PcoreUnsafeIntegerTest)
    const wrappedTimestamp = new BinaryWriter().tag(2, WireType.LengthDelimited).fork().tag(1, WireType.Varint).uint64(BigInt("18446744073709551516")).join().finish()
    const wrappedRaw = Buffer.concat([raw, wrappedTimestamp])
    expect(DataPb.fromBinary(wrappedRaw).compressedTimestampsContainer!.firstUnixTimestampMs).toBe(-100)
    expect(() => PcoreFile.decodePcoreBinary(wrappedRaw, { validate: false })).toThrow(WrongValueException)
    expect(() => PcoreFile.decodePcoreBinary(wrappedRaw)).toThrow("SafeIntegerReader: 64-bit integers must be safe integers")
  })

  test("PcoreNormalDataTest", () => {
    const path = nodePath.join(directory, "normalTest.pcore")

    const data = buildNormalData()

    const dataPbWrite = DataCompressor.compress(data)

    expect(() => PcoreFile.writePcoreBinary(dataPbWrite, path)).not.toThrow()
    expect(fs.existsSync(path)).toBe(true)
    expect(fs.statSync(path).size).toBeGreaterThan(0)

    const dataPbRead = PcoreFile.readPcoreBinary(path)

    expect(dataPbRead.sensors.length).toBe(4)
    expect(dataPbRead.sensors[0].type.oneofKind).toBe("electrocardiogram")
    if (dataPbRead.sensors[0].type.oneofKind === "electrocardiogram") {
      expect(dataPbRead.sensors[0].type.electrocardiogram.channel).toBe(1)
    }
    expect(dataPbRead.sensors[0].values.oneofKind).toBe("intValuesContainer")
    if (dataPbRead.sensors[0].values.oneofKind === "intValuesContainer") {
      expect(dataPbRead.sensors[0].values.intValuesContainer.values.length).toBe(3)
      expect(dataPbRead.sensors[0].values.intValuesContainer.values).toStrictEqual([1, 1, 1])
    }

    expect(dataPbRead.sensors[1].type.oneofKind).toBe("photoplethysmograph")
    if (dataPbRead.sensors[1].type.oneofKind === "photoplethysmograph") {
      expect(dataPbRead.sensors[1].type.photoplethysmograph.light.oneofKind).toBe("color")
      if (dataPbRead.sensors[1].type.photoplethysmograph.light.oneofKind === "color") {
        expect(dataPbRead.sensors[1].type.photoplethysmograph.light.color).toBe(Color.BLUE)
      }
    }
    expect(dataPbRead.sensors[1].values.oneofKind).toBe("intValuesContainer")
    if (dataPbRead.sensors[1].values.oneofKind === "intValuesContainer") {
      expect(dataPbRead.sensors[1].values.intValuesContainer.values.length).toBe(3)
      expect(dataPbRead.sensors[1].values.intValuesContainer.values).toStrictEqual([1, 1, 1])
    }

    expect(dataPbRead.sensors[2].type.oneofKind).toBe("photoplethysmograph")
    if (dataPbRead.sensors[2].type.oneofKind === "photoplethysmograph") {
      expect(dataPbRead.sensors[2].type.photoplethysmograph.light.oneofKind).toBe("wavelengthNm")
      if (dataPbRead.sensors[2].type.photoplethysmograph.light.oneofKind === "wavelengthNm") {
        expect(dataPbRead.sensors[2].type.photoplethysmograph.light.wavelengthNm).toBe(700)
      }
    }
    expect(dataPbRead.sensors[2].values.oneofKind).toBe("doubleValuesContainer")
    if (dataPbRead.sensors[2].values.oneofKind === "doubleValuesContainer") {
      expect(dataPbRead.sensors[2].values.doubleValuesContainer.values.length).toBe(3)
      expect(dataPbRead.sensors[2].values.doubleValuesContainer.values).toStrictEqual([1, 2, 3])
    }

    expect(dataPbRead.sensors[3].type.oneofKind).toBe("accelerometer")
    if (dataPbRead.sensors[3].type.oneofKind === "accelerometer") {
      expect(dataPbRead.sensors[3].type.accelerometer.type).toBe(AccelerometerType.Z_COORDINATE)
    }
    expect(dataPbRead.sensors[3].values.oneofKind).toBe("intValuesContainer")
    if (dataPbRead.sensors[3].values.oneofKind === "intValuesContainer") {
      expect(dataPbRead.sensors[3].values.intValuesContainer.values.length).toBe(3)
      expect(dataPbRead.sensors[3].values.intValuesContainer.values).toStrictEqual([1, 1, 1])
    }

    expect(dataPbRead.compressedTimestampsContainer).toBeDefined()
    expect(dataPbRead.compressedTimestampsContainer!.firstUnixTimestampMs).toBe(10)
    expect(dataPbRead.compressedTimestampsContainer!.sectionsSizes).toStrictEqual([3])
    expect(dataPbRead.compressedTimestampsContainer!.innerSectionsDurationsMs).toStrictEqual([10])
    expect(dataPbRead.compressedTimestampsContainer!.outerSectionsDurationsMs).toStrictEqual([0])

    expect(dataPbRead.metadata).toBeDefined()
    expect(dataPbRead.metadata!.timezoneOffsetMin).toBe(400)
    expect(dataPbRead.metadata!.device).toBeDefined()
    expect(dataPbRead.metadata!.device!.id).toBe("123")
    expect(dataPbRead.metadata!.device!.name).toBe("xyz")
    expect(dataPbRead.metadata!.device!.manufacturer).toBe("ABC")
    expect(dataPbRead.metadata!.device!.firmwareVersion).toBeDefined()
    expect(dataPbRead.metadata!.device!.firmwareVersion!.major).toBe(3)
    expect(dataPbRead.metadata!.device!.firmwareVersion!.minor).toBe(2)
    expect(dataPbRead.metadata!.device!.firmwareVersion!.patch).toBe(1)
    expect(dataPbRead.metadata!.pcoreVersion).toBeDefined()
    expect(dataPbRead.metadata!.pcoreVersion!.patch).toBe(PcoreVersion.patch)
    expect(dataPbRead.metadata!.pcoreVersion!.minor).toBe(PcoreVersion.minor)
    expect(dataPbRead.metadata!.pcoreVersion!.major).toBe(PcoreVersion.major)
  })

  test("JsonMinimalDataTest", () => {
    const path = nodePath.join(directory, "minimalTest.pcore.json")
    const sensor = new SensorBuilder().withIntValues([7]).withElectrocardiogramChannel(1).build()
    const dataPbWrite = DataCompressor.compress(new DataBuilder().withTimestamps([1]).withSensor(sensor).build())
    const dataJsonWrite = Converter.convertToJson(dataPbWrite, DataForm.Compressed)
    expect(() => PcoreFile.writePcoreJson(dataJsonWrite, path)).not.toThrow()
    expect(fs.existsSync(path)).toBe(true)

    const dataJsonRead = PcoreFile.readPcoreJson(path)

    expect(dataJsonWrite).toBe(dataJsonRead)
  })

  test("JsonNormalDataTest", () => {
    const path = nodePath.join(directory, "normalTest.pcore.json")

    const data = buildNormalData()

    const dataPbWrite = DataCompressor.compress(data)
    const dataJsonWrite = Converter.convertToJson(dataPbWrite, DataForm.Compressed)

    expect(() => PcoreFile.writePcoreJson(dataJsonWrite, path)).not.toThrow()
    expect(fs.existsSync(path)).toBe(true)
    expect(fs.statSync(path).size).toBeGreaterThan(0)

    const dataJsonRead = PcoreFile.readPcoreJson(path)

    expect(dataJsonWrite).toBe(dataJsonRead)
  })
})
