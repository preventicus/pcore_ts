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
}

/**
 * Utility class for reading and writing Pcore data in binary and JSON formats.
 * It is not named `File`, because that is a global class of browsers and Node.js.
 *
 * Writing replaces a file as a whole: the content is written into a new file next to it (`<path>.tmp-<hex>`), which then
 * takes the place of the old file. If writing fails, e.g. because the disk is full, the old file is left as it was.
 * The directory must therefore be writable, an existing file keeps its permissions, and a symbolic link is followed.
 * A new file can only be read and written by its owner (0o600), since it holds health data; to share it with other users,
 * change its permissions after writing, they are kept when it is written again.
 */
export class PcoreFile {
  /**
   * Writes a DataPb object to disk as a Pcore binary file.
   * @param dataPb The DataPb object to write
   * @param path The target file path
   * @throws {InvalidDataException} If the data is structurally inconsistent, e.g. empty
   * @throws {WrongValueException} If a single value is outside of its allowed range
   */
  static writePcoreBinary(dataPb: DataPb, path: string) {
    Inspector.validateCompressed(dataPb)
    const raw = DataPb.toBinary(dataPb)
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
   * @throws {InvalidDataException} If the content cannot be decoded, e.g. a truncated file or a file of
   *                                another format, or if the data is structurally inconsistent, e.g. empty
   * @throws {WrongValueException} If a single value is outside of its allowed range, e.g. a 64-bit integer
   *                               that is not a safe JavaScript integer
   */
  static readPcoreBinary(path: string, options: ReadPcoreBinaryOptions = {}): DataPb {
    return PcoreFile.decodeAndValidate(fs.readFileSync(path), options, "PcoreFile.readPcoreBinary", "file")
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
   * @throws {InvalidDataException} If the bytes cannot be decoded, e.g. truncated content or content of
   *                                another format, or if the data is structurally inconsistent, e.g. empty
   * @throws {WrongValueException} If a single value is outside of its allowed range, e.g. a 64-bit integer
   *                               that is not a safe JavaScript integer
   */
  static decodePcoreBinary(bytes: Uint8Array, options: ReadPcoreBinaryOptions = {}): DataPb {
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
      // every other decoding error means that the content is truncated, damaged or not Pcore data
      throw new InvalidDataException(functionName, `The ${subject} cannot be decoded as Pcore data (${String(error)})`)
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
   * @returns The file content as a UTF-8 string
   */
  static readPcoreJson(path: string): string {
    return fs.readFileSync(path, { encoding: "utf8" })
  }
}

/**
 * The former name of `PcoreFile`.
 * @deprecated Use `PcoreFile` instead. `File` hides the global class of the same name.
 */
export const File = PcoreFile
