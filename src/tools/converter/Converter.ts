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

import {
  AccelerometerType,
  Color,
  DataPb,
  Metadata,
  Photoplethysmograph,
  Sensor
} from "@/ProtobufDefinitions"
import { DataCompressor } from "@/compress/DataCompressor"
import { Data } from "@/models/Data"
import { DataDecompressor } from "@/decompress/DataDecompressor"
import { DataForm } from "@tools/converter/DataForm"
import { UnixTimestamps } from "@/models/UnixTimestamp"
import { Inspector } from "@tools/inspector/Inspector"
import { InvalidDataException } from "@/Exception"
import { JsonStructure } from "@tools/converter/JsonStructure"
import { getPhotoplethysmographColor, getPhotoplethysmographWavelength, getValues } from "@/util/SensorAccessors"

interface DecompressedSensorWithoutTypeJson {
  valuesType: string
  values: number[]
}

interface DecompressedPhotoplethysmographSensorJson extends DecompressedSensorWithoutTypeJson {
  photoplethysmograph: {
    wavelengthNm?: number
    color?: string | number
    channel?: number
  }
}

interface DecompressedAccelerometerSensorJson extends DecompressedSensorWithoutTypeJson {
  accelerometer: {
    type: string | number
    channel?: number
  }
}

interface DecompressedElectrocardiogramSensorJson extends DecompressedSensorWithoutTypeJson {
  electrocardiogram: {
    channel?: number
  }
}

type DecompressedSensor =
  | DecompressedPhotoplethysmographSensorJson
  | DecompressedAccelerometerSensorJson
  | DecompressedElectrocardiogramSensorJson
  | DecompressedSensorWithoutTypeJson

interface DecompressedPcoreJson {
  metadata?: Metadata
  timestamps: UnixTimestamps
  sensors: DecompressedSensor[]
}

/**
 * Options of `Converter.convertFromJson`.
 */
export interface ConvertFromJsonOptions {
  /**
   * The largest accepted size of the JSON string in UTF-8 bytes, as in a file; a larger string is rejected with an
   * `InvalidDataException` before it is parsed. Unset (the default), there is no limit of this library.
   * See `ReadPcoreBinaryOptions.maxSizeInBytes`.
   */
  maxSizeInBytes?: number
}

/**
 * The Converter class provides static methods to convert between
 * compressed Protobuf data (DataPb) and a human-readable JSON format.
 */
export class Converter {
  /**
   * Converts a protobuf data object to a JSON string representation.
   *
   * Depending on the data form, this either returns the compressed data in the protobuf JSON format,
   * which every protobuf implementation can read with the Pcore proto file, or a human-readable
   * decompressed format of this library.
   *
   * JSON is meant for viewing data, for debugging and for tests; the only exchange format of Pcore is the binary
   * file. Showing data as JSON is therefore not writing it: every data that may be read can be converted, also
   * data of an older or of a newer version. JSON of data of a newer version may lack what this library does not know.
   *
   * @param dataPb - The protobuf data object to be converted.
   * @param dataForm - The form of the JSON to write (compressed or decompressed).
   * @param indent - Optional. Number of spaces to use for pretty-printing the output JSON.
   *                 If set to 0 (default), the output will be minified.
   * @returns A JSON string representing the protobuf data.
   * @throws {InvalidDataException} If the data is structurally inconsistent.
   * @throws {WrongValueException} If a single value is outside of its allowed range.
   * @throws {UnsupportedVersionException} If the data needs an implementation of a newer version of the Pcore
   *                                       specification than this library implements, or of another major version.
   */
  static convertToJson(dataPb: DataPb, dataForm: DataForm, indent: number = 0): string {
    switch (dataForm) {
      case DataForm.Compressed: {
        Inspector.validateCompressed(dataPb)
        return DataPb.toJsonString(dataPb, { prettySpaces: indent })
      }
      case DataForm.Decompressed: {
        const data = DataDecompressor.decompress(dataPb) // validation is done in decompress method
        const decompressedPcoreJson: DecompressedPcoreJson = {
          metadata: data.metadata,
          timestamps: data.timestamps,
          sensors: data.sensors.map(Converter.toDecompressedSensorJson)
        }
        return JSON.stringify(decompressedPcoreJson, null, indent)
      }
    }
  }

  /**
   * Converts a JSON string back into a DataPb object.
   * Accepts compressed JSON (the protobuf JSON format, also when written by another protobuf
   * implementation) and the decompressed JSON of this library.
   *
   * Compressed JSON is returned as it was read, with its versions. To save it as a Pcore binary file, pass the
   * result to `PcoreFile.writePcoreBinary`, which decompresses and compresses it with all rules.
   *
   * @param json - The JSON string to convert.
   * @param options - Optional. `{ maxSizeInBytes }` rejects a larger string (in UTF-8 bytes) before it is parsed.
   * @returns A DataPb object reconstructed from the JSON.
   * @throws {InvalidDataException} If the string is larger than `options.maxSizeInBytes`, is not valid JSON, does not
   *                                have the structure of one of the two forms or holds structurally inconsistent data.
   * @throws {WrongValueException} If a single value is outside of its allowed range.
   * @throws {UnsupportedVersionException} If the data needs an implementation of a newer version of the Pcore
   *                                       specification than this library implements, or of another major version.
   *                                       For compressed JSON its minimum reader version decides, for decompressed
   *                                       JSON, which is compressed here, its `pcoreVersion`.
   */
  static convertFromJson(json: string, options: ConvertFromJsonOptions = {}): DataPb {
    if (options.maxSizeInBytes !== undefined && Converter.utf8Length(json, options.maxSizeInBytes) > options.maxSizeInBytes) {
      throw new InvalidDataException("Converter.convertFromJson", `The JSON is larger than the maximum of ${options.maxSizeInBytes} bytes given in the options`)
    }
    const parsedJson = JsonStructure.parseObject(json)
    if (JsonStructure.isCompressed(parsedJson)) {
      const dataPb = JsonStructure.parseCompressed(parsedJson)
      Inspector.validateCompressed(dataPb)
      return dataPb
    }
    JsonStructure.checkDecompressed(parsedJson)
    const decompressedPcoreJson = parsedJson as unknown as DecompressedPcoreJson
    const data: Data = {
      metadata: JsonStructure.parseMetadata(parsedJson.metadata),
      timestamps: decompressedPcoreJson.timestamps,
      sensors: decompressedPcoreJson.sensors.map(Converter.fromDecompressedSensorJson)
    }
    return DataCompressor.compress(data) // validation is done in compress method
  }

  /**
   * Converts a Sensor protobuf object into a decompressed JSON representation.
   *
   * Sensors without a sensor type or photoplethysmographs without light can occur in
   * decompressed legacy files; they are written without the missing parts.
   *
   * @param sensor - The Sensor protobuf object.
   * @returns A DecompressedSensor JSON object.
   */
  private static toDecompressedSensorJson(sensor: Sensor): DecompressedSensor {
    const values = getValues(sensor)
    /* istanbul ignore if */
    if (values === undefined) {
      // currently unreachable code since the validator captures this error before
      throw new Error("Sensor values must be intValuesContainer or doubleValuesContainer")
    }
    const valuesType = sensor.values.oneofKind as string

    switch (sensor.type.oneofKind) {
      case "accelerometer": {
        return {
          valuesType,
          values,
          accelerometer: {
            type: Converter.enumToJson(AccelerometerType, sensor.type.accelerometer.type),
            channel: sensor.type.accelerometer.channel
          }
        } satisfies DecompressedAccelerometerSensorJson
      }
      case "photoplethysmograph": {
        const wavelengthNm = getPhotoplethysmographWavelength(sensor)
        const color = getPhotoplethysmographColor(sensor)
        return {
          valuesType,
          values,
          photoplethysmograph: {
            ...(wavelengthNm !== undefined ? { wavelengthNm } : {}),
            ...(color !== undefined ? { color: Converter.enumToJson(Color, color) } : {}),
            channel: sensor.type.photoplethysmograph.channel
          }
        } satisfies DecompressedPhotoplethysmographSensorJson
      }
      case "electrocardiogram": {
        return {
          valuesType,
          values,
          electrocardiogram: {
            channel: sensor.type.electrocardiogram.channel
          }
        } satisfies DecompressedElectrocardiogramSensorJson
      }
      default: {
        return { valuesType, values } satisfies DecompressedSensorWithoutTypeJson
      }
    }
  }

  /**
   * Converts a decompressed JSON representation of a sensor back into a Sensor protobuf object.
   *
   * Missing `channel` fields (e.g. in JSON written before they existed) default to 0.
   * A sensor without sensor type is converted as such and rejected by the validation in `DataCompressor.compress`.
   *
   * @param sensor - The decompressed sensor JSON object.
   * @returns A Sensor protobuf object.
   * @throws {InvalidDataException} If the value type is unsupported.
   */
  private static fromDecompressedSensorJson(sensor: DecompressedSensor): Sensor {
    const values: Sensor["values"] = (() => {
      switch (sensor.valuesType) {
        case "intValuesContainer": {
          return { oneofKind: "intValuesContainer", intValuesContainer: { values: sensor.values } }
        }
        case "doubleValuesContainer": {
          return { oneofKind: "doubleValuesContainer", doubleValuesContainer: { values: sensor.values } }
        }
        default: {
          throw new InvalidDataException("Converter.fromDecompressedSensorJson", "valuesType must be intValuesContainer or doubleValuesContainer")
        }
      }
    })()

    let type: Sensor["type"] = { oneofKind: undefined }
    if ("accelerometer" in sensor) {
      type = {
        oneofKind: "accelerometer",
        accelerometer: {
          type: Converter.parseEnum(AccelerometerType, sensor.accelerometer.type, AccelerometerType.UNSPECIFIED),
          channel: sensor.accelerometer.channel ?? 0
        }
      }
    } else if ("electrocardiogram" in sensor) {
      type = {
        oneofKind: "electrocardiogram",
        electrocardiogram: { channel: sensor.electrocardiogram.channel ?? 0 }
      }
    } else if ("photoplethysmograph" in sensor) {
      const photoplethysmograph = sensor.photoplethysmograph
      let light: Photoplethysmograph["light"] = { oneofKind: undefined }
      if (photoplethysmograph.color !== undefined) {
        light = { oneofKind: "color", color: Converter.parseEnum(Color, photoplethysmograph.color, Color.UNSPECIFIED) }
      } else if (photoplethysmograph.wavelengthNm !== undefined) {
        light = { oneofKind: "wavelengthNm", wavelengthNm: photoplethysmograph.wavelengthNm }
      }
      type = {
        oneofKind: "photoplethysmograph",
        photoplethysmograph: { light, channel: photoplethysmograph.channel ?? 0 }
      }
    }
    return { values, type }
  }

  /**
   * Returns an enum value for the decompressed form: its name, or its number if it has no name. A value without name comes
   * from a newer version of the specification (e.g. an accelerometer type 99); it is valid as long as the specification
   * does not restrict it, and writing it as number keeps it, as the protobuf JSON format does.
   */
  private static enumToJson(enumObject: Record<string | number, string | number>, value: number): string | number {
    const name = enumObject[value]
    return typeof name === "string" ? name : value
  }

  /**
   * Returns the length of `text` in UTF-8 bytes, but stops counting above `limit`, so that a huge string is not walked
   * through completely; a JavaScript string can hold any text, so the length in bytes is counted instead of copied.
   */
  private static utf8Length(text: string, limit: number): number {
    let length = 0
    for (let i = 0; i < text.length && length <= limit; i++) {
      const code = text.charCodeAt(i)
      if (code < 0x80) {
        length += 1
      } else if (code < 0x800) {
        length += 2
      } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
        // a surrogate pair: one character of four bytes
        length += 4
        i++
      } else {
        length += 3
      }
    }
    return length
  }

  /**
   * Returns the enum value with the given name, or `unknownValue` if the name is not a member of the enum. Unknown names
   * are therefore rejected by the validation of the allowed sensor values. A number is the value itself (see `enumToJson`);
   * whether it is an allowed value, and an integer, is checked by the validation.
   */
  private static parseEnum<T extends number>(enumObject: Record<string, string | number>, nameOrValue: string | number, unknownValue: T): T {
    if (typeof nameOrValue === "number") {
      return nameOrValue as T
    }
    const value = enumObject[nameOrValue]
    return typeof value === "number" ? value as T : unknownValue
  }
}
