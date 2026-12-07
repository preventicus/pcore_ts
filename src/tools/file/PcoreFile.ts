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

import { DataPb } from "@/ProtobufDefinitions"
import { InvalidDataException, WrongValueException } from "@/Exception"
import { DataCompressor } from "@/compress/DataCompressor"
import { DataDecompressor } from "@/decompress/DataDecompressor"
import { Inspector } from "@tools/inspector/Inspector"
import { SafeIntegerReader } from "@tools/file/SafeIntegerReader"
import { randomBytes } from "node:crypto"
import * as fs from "node:fs"

/**
 * Options of `PcoreFile.readPcoreBinary` and `PcoreFile.decodePcoreBinary`.
 */
export interface ReadPcoreBinaryOptions {
  /**
   * Whether the decoded data is validated with `Inspector.validateCompressed`. Defaults to `true`.
   *
   * Set it to `false` only to examine a file that the validation rejects, e.g. to find out what is wrong with it.
   * The returned data is then not checked: the `get...` methods of the `Inspector` may return meaningless
   * results for it, and decompressing or converting it still fails.
   */
  validate?: boolean

  /**
   * The largest accepted size of the file or bytes in bytes; larger input is rejected with an `InvalidDataException`
   * before it is read or decoded. Unset (the default), there is no limit of this library.
   *
   * Set it when the data comes from a source you do not control: decoding and decompressing can need about 35 times
   * the size of the data in memory, e.g. 1.6 GiB for a valid file of 48 MiB with one byte per value. Usual recordings
   * are far smaller (about 500 KB), so e.g. 50 MB leaves room.
   */
  maxSizeInBytes?: number
}

/**
 * Options of `PcoreFile.readPcoreJson`.
 */
export interface ReadPcoreJsonOptions {
  /**
   * The largest accepted size of the file in bytes; a larger file is rejected with an `InvalidDataException` before it
   * is read. Unset (the default), there is no limit of this library. See `ReadPcoreBinaryOptions.maxSizeInBytes`.
   */
  maxSizeInBytes?: number
}

/**
 * Utility class for reading and writing Pcore data in binary and JSON formats.
 * It is not named `File`, because that is a global class of browsers and Node.js.
 *
 * The binary *.pcore file is the only exchange format of Pcore. Only data that this library has compressed itself is
 * written in it (writing rule of the Pcore specification), so `writePcoreBinary` and `encodePcoreBinary` decompress and
 * compress the data they are given: what they write always has the version of the specification that this library
 * implements and satisfies all rules for compressing. JSON is for viewing, debugging and tests.
 *
 * Writing replaces a file as a whole: the content is written into a new file next to it (`<path>.tmp-<hex>`), which then
 * takes the place of the old file. If writing fails, e.g. because the disk is full, the old file is left as it was.
 * The directory must therefore be writable, an existing file keeps its permissions, and a symbolic link is followed.
 * A new file can only be read and written by its owner (0o600), since it holds health data; to share it with other users,
 * change its permissions after writing, they are kept when it is written again.
 */
export class PcoreFile {
  /**
   * Writes a DataPb object to disk as a Pcore binary file. The data is decompressed and compressed before it is
   * written, see `encodePcoreBinary`: the file holds the data as this library compresses it, with the versions of
   * this library, which is not necessarily the given object.
   * @param dataPb The DataPb object to write
   * @param path The target file path
   * @throws {InvalidDataException} If the data is structurally inconsistent, e.g. empty, or violates a rule for
   *                                compressing, e.g. two sensors with the same identification in data that was
   *                                written before the `channel` fields existed
   * @throws {WrongValueException} If a single value is outside of its allowed range
   * @throws {UnsupportedVersionException} If the data is of a newer version of the Pcore specification than this
   *                                       library implements, or of another major version
   */
  static writePcoreBinary(dataPb: DataPb, path: string) {
    PcoreFile.replaceFile(path, PcoreFile.encodePcoreBinary(dataPb))
  }

  /**
   * Returns the content of a Pcore binary file for a DataPb object, like `writePcoreBinary`, but as bytes instead of
   * writing a file. Use it for content that is not written to the local disk with `node:fs`, e.g. sent over the
   * network or written through another file system API. It is the counterpart of `decodePcoreBinary`.
   *
   * Always use this function instead of `DataPb.toBinary` to give out compressed data: only data that this library
   * has compressed itself may be written, and an object does not tell whether that is the case. The data is therefore
   * decompressed and compressed here, with all rules for decompressing and compressing. This saves data of an older
   * version as data of the implemented version, and it rejects data of a newer version, which this library can read
   * and show, but not save.
   * @param dataPb The DataPb object to encode
   * @returns The bytes of the Pcore binary file
   * @throws {InvalidDataException} If the data is structurally inconsistent, e.g. empty, or violates a rule for
   *                                compressing, e.g. two sensors with the same identification
   * @throws {WrongValueException} If a single value is outside of its allowed range
   * @throws {UnsupportedVersionException} If the data is of a newer version of the Pcore specification than this
   *                                       library implements, or of another major version
   */
  static encodePcoreBinary(dataPb: DataPb): Uint8Array {
    // validation is done in the decompress and in the compress method
    const ownDataPb = DataCompressor.compress(DataDecompressor.decompress(dataPb))
    return DataPb.toBinary(ownDataPb)
  }

  /**
   * Writes a DataPb object to disk as it is, without any rule and without setting the versions.
   *
   * This is only meant for test files, e.g. deliberately invalid ones to test how a reader handles them. Such files
   * are test data and not Pcore data: never offer this function as a way to save, and do not pass its files on as
   * measurements. Everything else is written with `writePcoreBinary`.
   * @param dataPb The DataPb object to write unchanged
   * @param path The target file path
   * @throws {InvalidDataException} If the data cannot be encoded at all, e.g. a negative number in an unsigned field
   */
  static writeTestFileWithoutChecks(dataPb: DataPb, path: string) {
    let raw: Uint8Array
    try {
      raw = DataPb.toBinary(dataPb)
    } catch {
      // the message of protobuf-ts is not passed on, since it quotes the value that it could not write
      throw new InvalidDataException("PcoreFile.writeTestFileWithoutChecks", "The data cannot be encoded as Pcore data")
    }
    PcoreFile.replaceFile(path, raw)
  }

  /**
   * Reads a Pcore binary file from disk, deserializes it into a DataPb object and validates it.
   * Data from a file is therefore valid compressed data, as the `Inspector` and the `Converter` expect it.
   * Errors of the file system, e.g. a missing file, are passed on unchanged.
   * @param path The path to the binary file
   * @param options Optional. `{ validate: false }` returns the decoded data without validating it,
   *                which is meant for examining a file that the validation rejects
   * @returns The deserialized DataPb object, validated unless the validation was switched off
   * @throws {InvalidDataException} If the file is larger than `options.maxSizeInBytes` (it is not read then), if the
   *                                content cannot be decoded, e.g. a truncated file or a file of another format, or
   *                                if the data is structurally inconsistent, e.g. empty
   * @throws {WrongValueException} If a single value is outside of its allowed range, e.g. a 64-bit integer
   *                               that is not a safe JavaScript integer
   * @throws {UnsupportedVersionException} If the data needs an implementation of a newer version of the Pcore
   *                                       specification than this library implements, or of another major version
   */
  static readPcoreBinary(path: string, options: ReadPcoreBinaryOptions = {}): DataPb {
    const raw = PcoreFile.readLimited(path, options.maxSizeInBytes, "PcoreFile.readPcoreBinary")
    return PcoreFile.decodeAndValidate(raw, options, "PcoreFile.readPcoreBinary", "file")
  }

  /**
   * Deserializes the content of a Pcore binary file into a DataPb object and validates it, like `readPcoreBinary`,
   * but from bytes instead of a path. Use it for content that is not read from the local disk with `node:fs`,
   * e.g. received over the network or read through another file system API.
   *
   * Always use this function instead of `DataPb.fromBinary` for such content: `DataPb.fromBinary` alone does not
   * check that every 64-bit integer is a safe JavaScript integer and turns some unsigned values close to 2^64
   * into small negative numbers without any error.
   * @param bytes The content of a Pcore binary file
   * @param options Optional. `{ validate: false }` returns the decoded data without validating it,
   *                which is meant for examining data that the validation rejects
   * @returns The deserialized DataPb object, validated unless the validation was switched off
   * @throws {InvalidDataException} If the bytes are more than `options.maxSizeInBytes`, if they cannot be decoded,
   *                                e.g. truncated content or content of another format, or if the data is
   *                                structurally inconsistent, e.g. empty
   * @throws {WrongValueException} If a single value is outside of its allowed range, e.g. a 64-bit integer
   *                               that is not a safe JavaScript integer
   * @throws {UnsupportedVersionException} If the data needs an implementation of a newer version of the Pcore
   *                                       specification than this library implements, or of another major version
   */
  static decodePcoreBinary(bytes: Uint8Array, options: ReadPcoreBinaryOptions = {}): DataPb {
    if (options.maxSizeInBytes !== undefined && bytes.length > options.maxSizeInBytes) {
      throw new InvalidDataException("PcoreFile.decodePcoreBinary", PcoreFile.largerThanMaximumMessage("The data", options.maxSizeInBytes))
    }
    return PcoreFile.decodeAndValidate(bytes, options, "PcoreFile.decodePcoreBinary", "data")
  }

  /**
   * Decodes and, unless switched off, validates the content of a Pcore binary file.
   * @param functionName The public function that is called, for the exception message
   * @param subject What the bytes are called in the exception message
   */
  private static decodeAndValidate(raw: Uint8Array, options: ReadPcoreBinaryOptions, functionName: string, subject: "file" | "data"): DataPb {
    let dataPb: DataPb
    try {
      dataPb = DataPb.fromBinary(raw, { readerFactory: bytes => new SafeIntegerReader(bytes) })
    } catch (error) {
      // thrown by the SafeIntegerReader for a 64-bit integer outside of ±(2^53 - 1)
      if (error instanceof WrongValueException) {
        throw error
      }
      // A list of values longer than the longest JavaScript array (a valid, but very large file) is not a damaged file.
      // The text is the one of the JavaScript engine, which protobuf-ts passes on unchanged.
      if (error instanceof RangeError && error.message === "Invalid array length") {
        throw new InvalidDataException(functionName, `The ${subject} holds more values than a JavaScript array can hold`)
      }
      // Every other decoding error means that the content is truncated, damaged or not Pcore data.
      // The message of protobuf-ts is not passed on: the text is fixed, as in the C++ implementation.
      throw new InvalidDataException(functionName, `The ${subject} cannot be decoded as Pcore data`)
    }
    if (options.validate ?? true) {
      Inspector.validateCompressed(dataPb)
    }
    return dataPb
  }

  /**
   * Writes a JSON string to disk as a Pcore JSON file.
   * @param json The JSON string to write
   * @param path The target file path
   */
  static writePcoreJson(json: string, path: string) {
    PcoreFile.replaceFile(path, json)
  }

  /**
   * Replaces the file at `path` with `content`, or creates it.
   *
   * The content is written into a new file next to it, which then replaces the old file by renaming. Renaming within a
   * directory is atomic, so the file at `path` is always either the complete old or the complete new one: a full disk or a
   * terminated process leaves the old file intact (at most a stale temporary file remains when the process is terminated).
   * If `path` is a symbolic link, the file it points to is replaced, as when writing into it. An existing file keeps its
   * permissions; a new one can only be read and written by its owner (0o600). Errors of the file system are passed on unchanged.
   */
  private static replaceFile(path: string, content: string | Uint8Array) {
    const targetPath = PcoreFile.resolveSymbolicLink(path)
    const temporaryPath = `${targetPath}.tmp-${randomBytes(8).toString("hex")}`
    // "wx": the temporary file is created and never an existing file opened, so that nothing else is overwritten.
    // 0o600: only the owner may read and write it, since it holds health data (further restricted by the umask as usual).
    const descriptor = fs.openSync(temporaryPath, "wx", 0o600)
    let isClosed = false
    try {
      if (fs.existsSync(targetPath)) {
        fs.fchmodSync(descriptor, fs.statSync(targetPath).mode & 0o7777)
      }
      fs.writeFileSync(descriptor, content, typeof content === "string" ? { encoding: "utf8" } : {})
      fs.fsyncSync(descriptor)
      isClosed = true
      fs.closeSync(descriptor)
      fs.renameSync(temporaryPath, targetPath)
    } catch (error) {
      if (!isClosed) {
        fs.closeSync(descriptor)
      }
      fs.rmSync(temporaryPath, { force: true })
      throw error
    }
  }

  /**
   * Returns the path of the file that `path` points to if it is a symbolic link, otherwise `path` itself, also if it does
   * not exist yet.
   */
  private static resolveSymbolicLink(path: string): string {
    try {
      return fs.realpathSync(path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return path
      }
      throw error
    }
  }

  /**
   * Reads a Pcore JSON file from disk and returns its content as a string.
   * @param path The path to the JSON file
   * @param options Optional. `{ maxSizeInBytes }` rejects a larger file before it is read
   * @returns The file content as a UTF-8 string
   * @throws {InvalidDataException} If the file is larger than `options.maxSizeInBytes`
   */
  static readPcoreJson(path: string, options: ReadPcoreJsonOptions = {}): string {
    // decoded as before by Buffer.toString, so that the content is the same as with fs.readFileSync(path, "utf8")
    return PcoreFile.readLimited(path, options.maxSizeInBytes, "PcoreFile.readPcoreJson").toString("utf8")
  }

  /**
   * Reads a whole file, but rejects it before reading if it is larger than `maxSizeInBytes`, and also if it has grown
   * beyond it while being read. Errors of the file system are passed on unchanged.
   */
  private static readLimited(path: string, maxSizeInBytes: number | undefined, functionName: string): Buffer {
    if (maxSizeInBytes === undefined) {
      return fs.readFileSync(path)
    }
    const tooLarge = () => new InvalidDataException(functionName, PcoreFile.largerThanMaximumMessage("The file", maxSizeInBytes))
    if (fs.statSync(path).size > maxSizeInBytes) {
      throw tooLarge()
    }
    const content = fs.readFileSync(path)
    if (content.length > maxSizeInBytes) {
      throw tooLarge()
    }
    return content
  }

  // the maximum is a setting, not a value of the data, so it may be part of the message
  private static largerThanMaximumMessage(subject: string, maxSizeInBytes: number): string {
    return `${subject} is larger than the maximum of ${maxSizeInBytes} bytes given in the options`
  }
}

/**
 * The former name of `PcoreFile`.
 * @deprecated Use `PcoreFile` instead. `File` hides the global class of the same name.
 */
export const File = PcoreFile
