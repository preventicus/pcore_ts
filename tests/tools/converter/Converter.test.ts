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

import { AccelerometerType, Color } from "@/ProtobufDefinitions"
import { Converter, DataBuilder, DataCompressor, DataForm, DataPb, InvalidDataException, SensorBuilder, UnsupportedVersionException, WrongValueException } from "@/index"
import { MinReaderVersion, PcoreVersion } from "@generated/pcoreVersion"
import { buildNormalData } from "@tests/helpers/normalData"

describe("ConverterTest", () => {
  test("NormalDataTest", () => {
    const data = buildNormalData()

    const dataPb = DataCompressor.compress(data)

    const decompressedJson = Converter.convertToJson(dataPb, DataForm.Decompressed)
    const compressedJson = Converter.convertToJson(dataPb, DataForm.Compressed)

    const dataPbConvertedFromDecompressedJson = Converter.convertFromJson(decompressedJson)
    const dataPbConvertedFromCompressedJson = Converter.convertFromJson(compressedJson)

    expect(dataPbConvertedFromDecompressedJson).toEqual(dataPbConvertedFromCompressedJson)
    expect(dataPbConvertedFromDecompressedJson).toEqual(dataPb)

    const sensorsJson = JSON.parse(decompressedJson).sensors
    expect(sensorsJson[1].photoplethysmograph).toEqual({ color: "BLUE", channel: 1 })
    expect(sensorsJson[2].photoplethysmograph).toEqual({ wavelengthNm: 700, channel: 0 })
    expect(sensorsJson[3].accelerometer).toEqual({ type: "Z_COORDINATE", channel: 2 })
  })

  function compressedEcgData(): DataPb {
    const sensor = new SensorBuilder()
      .withIntValues([1, 2, 3])
      .withElectrocardiogramChannel(1)
      .build()
    return DataCompressor.compress(new DataBuilder().withSensor(sensor).withTimestamps([10, 20, 30]).build())
  }

  function compressedEcgJson(): string {
    return Converter.convertToJson(compressedEcgData(), DataForm.Compressed)
  }

  function compressedPpgData(): DataPb {
    const sensor = new SensorBuilder()
      .withIntValues([1, 2, 3])
      .withPhotoplethysmographColor(Color.BLUE)
      .build()
    return DataCompressor.compress(new DataBuilder().withSensor(sensor).withTimestamps([10, 20, 30]).build())
  }

  test("CompressedJsonIsProtobufJsonTest", () => {
    // the compressed form is the protobuf JSON format, so every protobuf implementation can read it with the Pcore proto file
    const dataPb = DataCompressor.compress(buildNormalData())

    const json = Converter.convertToJson(dataPb, DataForm.Compressed)

    // read back by the standard JSON reader of the protobuf library instead of the Converter
    expect(DataPb.fromJsonString(json)).toEqual(dataPb)
    const parsedJson = JSON.parse(json)
    // no key of the in-memory representation of protobuf-ts
    expect(json).not.toContain("oneofKind")
    // a sensor holds its values container and its sensor type directly
    expect(parsedJson.sensors[1]).toEqual({ intValuesContainer: { values: ["1", "1", "1"] }, photoplethysmograph: { color: "COLOR_BLUE", channel: 1 } })
    expect(parsedJson.sensors[3].accelerometer).toEqual({ type: "TYPE_Z_COORDINATE", channel: 2 })
    // 64-bit integers are strings, fields with their default value (channel 0) are omitted
    expect(parsedJson.compressedTimestampsContainer.firstUnixTimestampMs).toBe("10")
    expect(parsedJson.sensors[2].photoplethysmograph).toEqual({ wavelengthNm: 700 })
  })

  test("CompressedJsonIndentTest", () => {
    const dataPb = compressedEcgData()
    const minifiedJson = Converter.convertToJson(dataPb, DataForm.Compressed)
    const indentedJson = Converter.convertToJson(dataPb, DataForm.Compressed, 2)

    expect(minifiedJson).not.toContain("\n")
    expect(indentedJson).toContain("\n  \"sensors\": [")
    expect(Converter.convertFromJson(indentedJson)).toEqual(dataPb)
  })

  test("ConvertFromCompressedJsonOfOtherImplementationTest", () => {
    // protobuf JSON written by another implementation may use the field names of the proto file,
    // numbers for 64-bit integers and numbers for enum values
    const json = JSON.stringify({
      metadata: { timezone_offset_min: 60, pcore_version: { major: 2, minor: 1 } },
      compressed_timestamps_container: { first_unix_timestamp_ms: 10, outer_sections_durations_ms: [0], inner_sections_durations_ms: [10], sections_sizes: [3] },
      sensors: [{ int_values_container: { values: [1, 1, 1] }, photoplethysmograph: { color: 3, channel: 4 } }]
    })

    const dataPb = Converter.convertFromJson(json)

    expect(dataPb.metadata!.timezoneOffsetMin).toBe(60)
    expect(dataPb.compressedTimestampsContainer).toEqual({ firstUnixTimestampMs: 10, outerSectionsDurationsMs: [0], innerSectionsDurationsMs: [10], sectionsSizes: [3] })
    expect(dataPb.sensors[0].values).toEqual({ oneofKind: "intValuesContainer", intValuesContainer: { values: [1, 1, 1] } })
    expect(dataPb.sensors[0].type).toEqual({ oneofKind: "photoplethysmograph", photoplethysmograph: { light: { oneofKind: "color", color: Color.BLUE }, channel: 4 } })
  })

  test("ConvertFromFormerCompressedJsonTest", () => {
    // before the protobuf JSON format, the compressed form was the in-memory object of protobuf-ts; it is not read anymore
    const formerJson = JSON.stringify(compressedEcgData())
    expect(formerJson).toContain("oneofKind")
    expect(() => Converter.convertFromJson(formerJson)).toThrow(InvalidDataException)
  })

  test("ConvertToJsonDecompressedWithoutSensorTypeTest", () => {
    // sensor types are not checked when decompressing, so that legacy files can be read
    const dataPb = compressedEcgData()
    dataPb.sensors[0].type = { oneofKind: undefined }

    const json = Converter.convertToJson(dataPb, DataForm.Decompressed)
    expect(JSON.parse(json).sensors[0]).toEqual({ valuesType: "intValuesContainer", values: [1, 2, 3] })

    // compressing requires a sensor type
    expect(() => Converter.convertFromJson(json)).toThrow(InvalidDataException)
  })

  test("ConvertToJsonDecompressedErrorInSensorValuesTest", () => {
    const dataPb = compressedEcgData()
    dataPb.sensors[0].values = { oneofKind: undefined }
    expect(() => Converter.convertToJson(dataPb, DataForm.Decompressed)).toThrow(InvalidDataException)
  })

  test("ConvertToJsonDecompressedErrorInPPGLightTest", () => {
    const dataPb = compressedPpgData()
    if (dataPb.sensors[0].type.oneofKind === "photoplethysmograph") {
      dataPb.sensors[0].type.photoplethysmograph.light = { oneofKind: undefined }
    }

    expect(() => Converter.convertToJson(dataPb, DataForm.Decompressed)).toThrow(InvalidDataException)
  })

  test("ConvertToJsonCompressedWithoutSensorTypeTest", () => {
    const dataPb = compressedEcgData()
    dataPb.sensors[0].type = { oneofKind: undefined }
    expect(Converter.convertFromJson(Converter.convertToJson(dataPb, DataForm.Compressed))).toEqual(dataPb)
  })

  test("ConvertToJsonCompressedErrorInSensorValuesTest", () => {
    const dataPb = compressedEcgData()
    dataPb.sensors[0].values = { oneofKind: undefined }
    expect(() => Converter.convertToJson(dataPb, DataForm.Compressed)).toThrow(InvalidDataException)
  })

  test("ConvertToJsonCompressedErrorInPPGLightTest", () => {
    const dataPb = compressedPpgData()
    if (dataPb.sensors[0].type.oneofKind === "photoplethysmograph") {
      dataPb.sensors[0].type.photoplethysmograph.light = { oneofKind: undefined }
    }
    expect(() => Converter.convertToJson(dataPb, DataForm.Compressed)).toThrow(InvalidDataException)
  })

  test("ConvertFromJsonErrorInSensorValuesTest", () => {
    // the unknown key is ignored, which leaves a sensor without values
    const dataJson = compressedEcgJson().replace("intValuesContainer", "itValuesContainer")
    expect(dataJson).toContain("itValuesContainer")
    expect(() => Converter.convertFromJson(dataJson)).toThrow(InvalidDataException)
  })

  test("ConvertFromJsonUnknownColorTest", () => {
    // unknown color names are read as COLOR_UNSPECIFIED, which is not an allowed color
    const json = JSON.stringify({
      timestamps: [10, 20, 30],
      sensors: [{ valuesType: "intValuesContainer", values: [1, 2, 3], photoplethysmograph: { color: "YELLOW" } }]
    })
    expect(() => Converter.convertFromJson(json)).toThrow(WrongValueException)
  })

  test("ConvertFromJsonUnknownValuesTypeTest", () => {
    const json = JSON.stringify({
      timestamps: [10, 20, 30],
      sensors: [{ valuesType: "stringValuesContainer", values: [1, 2, 3], electrocardiogram: { channel: 1 } }]
    })
    expect(() => Converter.convertFromJson(json)).toThrow(InvalidDataException)
  })

  test("ConvertFromJsonMalformedJsonTest", () => {
    // malformed input is reported as InvalidDataException instead of a SyntaxError or TypeError
    const malformedJsons = [
      "{nope",
      "null",
      "5",
      "[]",
      "{\"timestamps\": [1]}",
      "{\"sensors\": []}",
      "{\"timestamps\": [\"1\"], \"sensors\": []}",
      "{\"timestamps\": [1], \"sensors\": [5]}",
      "{\"timestamps\": [1], \"sensors\": [{\"valuesType\": \"intValuesContainer\"}]}",
      "{\"timestamps\": [1], \"sensors\": [{\"valuesType\": \"intValuesContainer\", \"values\": [1], \"electrocardiogram\": {\"channel\": \"1\"}}]}",
      "{\"timestamps\": [1], \"sensors\": [{\"valuesType\": \"intValuesContainer\", \"values\": [1], \"accelerometer\": 5}]}",
      "{\"timestamps\": [1], \"sensors\": [{\"valuesType\": \"intValuesContainer\", \"values\": [1], \"photoplethysmograph\": {\"wavelengthNm\": \"530\"}}]}",
      "{\"timestamps\": [1], \"sensors\": [], \"metadata\": 5}",
      "{\"compressedTimestampsContainer\": 5, \"sensors\": []}",
      "{\"compressedTimestampsContainer\": {\"firstUnixTimestampMs\": 1, \"sectionsSizes\": [1], \"innerSectionsDurationsMs\": [0]}, \"sensors\": []}"
    ]
    malformedJsons.forEach(json => {
      expect(() => Converter.convertFromJson(json)).toThrow(InvalidDataException)
    })
  })

  test("ConvertFromCompressedJsonMalformedSensorTest", () => {
    const dataPb = compressedEcgData()
    const json = compressedEcgJson()
    const parsedJson = JSON.parse(json)
    const sensorsNoArray = JSON.stringify({ ...parsedJson, sensors: 5 })
    const withoutValuesContainer = json.replace("\"intValuesContainer\":{", "\"otherContainer\":{")
    const typeMessageNoObject = json.replace("\"electrocardiogram\":{\"channel\":1}", "\"electrocardiogram\":5")
    const metadataNoObject = JSON.stringify({ ...parsedJson, metadata: 5 })
    const sensorNoObject = JSON.stringify({ ...parsedJson, sensors: [5] })
    expect(typeMessageNoObject).toContain("\"electrocardiogram\":5")

    expect(Converter.convertFromJson(json)).toEqual(dataPb)
    expect(() => Converter.convertFromJson(sensorsNoArray)).toThrow(InvalidDataException)
    expect(() => Converter.convertFromJson(withoutValuesContainer)).toThrow(InvalidDataException)
    expect(() => Converter.convertFromJson(typeMessageNoObject)).toThrow(InvalidDataException)
    expect(() => Converter.convertFromJson(metadataNoObject)).toThrow(InvalidDataException)
    expect(() => Converter.convertFromJson(sensorNoObject)).toThrow(InvalidDataException)
  })

  test("ConvertFromJsonUnknownAccelerometerTypeTest", () => {
    // unknown type names are read as TYPE_UNSPECIFIED, which is not an allowed accelerometer type
    const json = JSON.stringify({
      timestamps: [10, 20, 30],
      sensors: [{ valuesType: "intValuesContainer", values: [1, 2, 3], accelerometer: { type: "W_COORDINATE" } }]
    })
    expect(() => Converter.convertFromJson(json)).toThrow(WrongValueException)
  })

  test("ConvertUnknownAccelerometerTypeNumberTest", () => {
    // no spec counterpart, the decompressed form is not part of the spec: an accelerometer type without name in this
    // library (e.g. of a newer version of the specification) is valid, since the specification only forbids
    // TYPE_UNSPECIFIED; it is written as number, so that it is read back unchanged
    const sensor = new SensorBuilder().withIntValues([1, 2, 3]).withAccelerometerType(99 as AccelerometerType, 2).build()
    const dataPb = DataCompressor.compress(new DataBuilder().withTimestamps([10, 20, 30]).withSensor(sensor).build())

    const json = Converter.convertToJson(dataPb, DataForm.Decompressed)
    expect(JSON.parse(json).sensors[0].accelerometer).toEqual({ type: 99, channel: 2 })
    expect(Converter.convertFromJson(json)).toEqual(dataPb)
    // known values stay names
    expect(JSON.parse(Converter.convertToJson(DataCompressor.compress(buildNormalData()), DataForm.Decompressed)).sensors[3].accelerometer.type).toBe("Z_COORDINATE")
  })

  test("ConvertFromDecompressedJsonEnumNumbersTest", () => {
    // no spec counterpart: enum values may also be given as numbers, as written for values without name
    const sensors = (accelerometerType: unknown, color: unknown) => JSON.stringify({
      timestamps: [10, 20],
      sensors: [
        { valuesType: "intValuesContainer", values: [1, 2], accelerometer: { type: accelerometerType } },
        { valuesType: "intValuesContainer", values: [1, 2], photoplethysmograph: { color } }
      ]
    })
    expect(Converter.convertFromJson(sensors(1, 2))).toEqual(Converter.convertFromJson(sensors("X_COORDINATE", "RED")))
    expect(Converter.convertFromJson(sensors(1.0, 2))).toEqual(Converter.convertFromJson(sensors("X_COORDINATE", "RED")))
    const negativeType = Converter.convertFromJson(sensors(-5, 2)).sensors[0].type
    expect(negativeType.oneofKind === "accelerometer" && negativeType.accelerometer.type).toBe(-5)

    expect(() => Converter.convertFromJson(sensors(0, 2))).toThrow(WrongValueException) // TYPE_UNSPECIFIED
    expect(() => Converter.convertFromJson(sensors(1, 99))).toThrow(WrongValueException) // not an allowed color
    expect(() => Converter.convertFromJson(sensors(1.5, 2))).toThrow(WrongValueException) // not an integer
    expect(() => Converter.convertFromJson(sensors(2147483648, 2))).toThrow(WrongValueException) // beyond int32
    expect(() => Converter.convertFromJson(sensors([], 2))).toThrow(InvalidDataException)
  })

  test("ConvertFromDecompressedJsonWithoutEcgChannelTest", () => {
    const json = JSON.stringify({
      timestamps: [10, 20, 30],
      sensors: [{ valuesType: "intValuesContainer", values: [1, 2, 3], electrocardiogram: {} }]
    })
    const dataPb = Converter.convertFromJson(json)
    expect(dataPb.sensors[0].type).toEqual({ oneofKind: "electrocardiogram", electrocardiogram: { channel: 0 } })
  })

  test("ConvertFromDecompressedJsonWithoutChannelTest", () => {
    // decompressed JSON written before the channel fields existed
    const json = JSON.stringify({
      timestamps: [10, 20, 30],
      sensors: [
        { valuesType: "intValuesContainer", values: [1, 2, 3], photoplethysmograph: { color: "GREEN" } },
        { valuesType: "intValuesContainer", values: [4, 5, 6], accelerometer: { type: "X_COORDINATE" } }
      ]
    })
    const dataPb = Converter.convertFromJson(json)
    expect(dataPb.sensors[0].type.oneofKind === "photoplethysmograph" && dataPb.sensors[0].type.photoplethysmograph.channel).toBe(0)
    expect(dataPb.sensors[1].type.oneofKind === "accelerometer" && dataPb.sensors[1].type.accelerometer.channel).toBe(0)
  })

  test("ConvertFromCompressedJsonWithoutChannelTest", () => {
    // a missing field has its default value in protobuf JSON, which also covers JSON written before the channel fields existed
    const json = compressedEcgJson().replace("\"electrocardiogram\":{\"channel\":1}", "\"electrocardiogram\":{}")
    expect(json).toContain("\"electrocardiogram\":{}")

    const dataPb = Converter.convertFromJson(json)

    expect(dataPb.sensors[0].type).toEqual({ oneofKind: "electrocardiogram", electrocardiogram: { channel: 0 } })
    expect(() => DataPb.toBinary(dataPb)).not.toThrow()
  })

  test("ConvertJsonVersionsTest", () => {
    // no spec counterpart, the spec does not cover the conversion: both JSON forms hold the two versions,
    // and JSON that needs a newer implementation is reported as such
    const sensor = { valuesType: "intValuesContainer", values: [1, 2, 3], electrocardiogram: { channel: 1 } }
    const newerVersion = { major: PcoreVersion.major, minor: PcoreVersion.minor + 1, patch: 0 }
    const supportedVersion = { major: PcoreVersion.major, minor: PcoreVersion.minor, patch: 0 }

    for (const dataForm of [DataForm.Compressed, DataForm.Decompressed]) {
      const metadata = JSON.parse(Converter.convertToJson(compressedEcgData(), dataForm)).metadata
      // the compressed form omits numbers that are 0, as the protobuf JSON format does
      expect(metadata.pcoreVersion).toMatchObject({ major: PcoreVersion.major, minor: PcoreVersion.minor })
      expect(metadata.minReaderVersion).toMatchObject({ major: MinReaderVersion.major, minor: MinReaderVersion.minor })
    }

    // compressed JSON is checked like data to decompress: the minimum reader version decides
    const compressedJson = (metadata: object) => JSON.stringify({ ...JSON.parse(compressedEcgJson()), metadata })
    expect(() => Converter.convertFromJson(compressedJson({ pcoreVersion: newerVersion }))).toThrow(UnsupportedVersionException)
    expect(() => Converter.convertFromJson(compressedJson({ pcoreVersion: newerVersion, minReaderVersion: newerVersion }))).toThrow(UnsupportedVersionException)
    expect(Converter.convertFromJson(compressedJson({ pcoreVersion: newerVersion, minReaderVersion: supportedVersion })).metadata!.pcoreVersion).toEqual(newerVersion)
    // the proto field names are read too
    expect(() => Converter.convertFromJson(compressedJson({ min_reader_version: newerVersion }))).toThrow(UnsupportedVersionException)

    // decompressed JSON is compressed when it is read: the pcore_version decides, and the result gets the versions of this library
    const decompressedJson = (metadata: object) => JSON.stringify({ metadata, timestamps: [10, 20, 30], sensors: [sensor] })
    expect(() => Converter.convertFromJson(decompressedJson({ pcoreVersion: newerVersion, minReaderVersion: supportedVersion }))).toThrow(UnsupportedVersionException)
    const dataPb = Converter.convertFromJson(decompressedJson({ pcoreVersion: { major: 2, minor: 0, patch: 0 }, minReaderVersion: newerVersion }))
    expect(dataPb.metadata!.pcoreVersion).toEqual(PcoreVersion)
    expect(dataPb.metadata!.minReaderVersion).toEqual(MinReaderVersion)

    // writing JSON validates as well
    const newerDataPb = compressedEcgData()
    newerDataPb.metadata!.minReaderVersion = newerVersion
    for (const dataForm of [DataForm.Compressed, DataForm.Decompressed]) {
      expect(() => Converter.convertToJson(newerDataPb, dataForm)).toThrow(UnsupportedVersionException)
    }
  })

  test("ConvertFromJsonEmptyMetadataTest", () => {
    // missing metadata fields get their default value, so the data can be written as binary afterwards
    const sensor = { valuesType: "intValuesContainer", values: [1, 2, 3], electrocardiogram: { channel: 1 } }
    const decompressedJson = JSON.stringify({ metadata: {}, timestamps: [10, 20, 30], sensors: [sensor] })
    const compressedJson = JSON.stringify({ ...JSON.parse(compressedEcgJson()), metadata: {} })

    for (const json of [decompressedJson, compressedJson]) {
      const dataPb = Converter.convertFromJson(json)
      expect(dataPb.metadata!.timezoneOffsetMin).toBe(0)
      expect(dataPb.metadata!.device).toBeUndefined()
      expect(() => DataPb.toBinary(dataPb)).not.toThrow()
    }
  })

  test("ConvertFromJsonMaxSizeTest", () => {
    // no spec counterpart: a reader of JSON from sources it does not control can limit its size in UTF-8 bytes, as in a
    // file; a larger string is rejected before it is parsed
    for (const json of [compressedEcgJson(), Converter.convertToJson(compressedEcgData(), DataForm.Decompressed)]) {
      const size = Buffer.byteLength(json, "utf8")
      expect(Converter.convertFromJson(json, { maxSizeInBytes: size })).toEqual(compressedEcgData())
      expect(() => Converter.convertFromJson(json, { maxSizeInBytes: size - 1 })).toThrow(`larger than the maximum of ${size - 1} bytes`)
    }
    // characters of two, three and four bytes count as such
    const text = "{\"name\": \"Gerät € 😀\"}"
    const size = Buffer.byteLength(text, "utf8")
    expect(() => Converter.convertFromJson(text, { maxSizeInBytes: size - 1 })).toThrow("larger than the maximum")
    expect(() => Converter.convertFromJson(text, { maxSizeInBytes: size })).not.toThrow("larger than the maximum")
    // the limit is checked before parsing, so also JSON that is not valid is rejected because of its size
    expect(() => Converter.convertFromJson("{nope", { maxSizeInBytes: 3 })).toThrow("larger than the maximum")
  })

  test("ConvertFromJsonMalformedMetadataTest", () => {
    // metadata fields of the wrong type are rejected when reading and not only when writing the binary
    const malformedMetadata = [
      { timezoneOffsetMin: "abc" },
      { timezoneOffsetMin: 1.5 },
      { device: 5 },
      { device: { name: 5 } },
      { device: { firmwareVersion: "1.0" } },
      { pcoreVersion: { major: -1 } }
    ]
    const sensor = { valuesType: "intValuesContainer", values: [1, 2, 3], electrocardiogram: { channel: 1 } }
    malformedMetadata.forEach(metadata => {
      const decompressedJson = JSON.stringify({ metadata, timestamps: [10, 20, 30], sensors: [sensor] })
      const compressedJson = JSON.stringify({ ...JSON.parse(compressedEcgJson()), metadata })
      expect(() => Converter.convertFromJson(decompressedJson)).toThrow(InvalidDataException)
      expect(() => Converter.convertFromJson(compressedJson)).toThrow(InvalidDataException)
    })
  })

  test("ConvertFromJsonMessagesWithoutInputValuesTest", () => {
    // no spec counterpart: exception messages end up in logs and must not quote values of the input, which may be
    // personal data; the name of the field of the proto file is kept, since it helps to find the error
    const sensor = { valuesType: "intValuesContainer", values: [1, 2, 3], electrocardiogram: { channel: 1 } }
    const jsonsAndFieldNames: [string, string][] = [
      [JSON.stringify({ timestamps: [10, 20, 30], sensors: [{ ...sensor, valuesType: "Patient Max Mustermann" }] }), "valuesType"],
      [JSON.stringify({ metadata: { timezoneOffsetMin: "Patient Max Mustermann" }, timestamps: [10, 20, 30], sensors: [sensor] }), "Data.Metadata.timezone_offset_min"],
      [JSON.stringify({ metadata: { device: { id: 4711 } }, timestamps: [10, 20, 30], sensors: [sensor] }), "Data.Metadata.Device.id"],
      [JSON.stringify({ metadata: { device: { firmwareVersion: "Patient Max Mustermann" } }, timestamps: [10, 20, 30], sensors: [sensor] }), "Version"],
      [JSON.stringify({ ...JSON.parse(compressedEcgJson()), metadata: { device: { id: 4711 } } }), "Data.Metadata.Device.id"],
      [compressedEcgJson().replace("\"firstUnixTimestampMs\":\"10\"", "\"firstUnixTimestampMs\":\"Patient Max Mustermann\""), "Data.CompressedTimestampsContainer.first_unix_timestamp_ms"]
    ]
    jsonsAndFieldNames.forEach(([json, fieldName]) => {
      expect(() => Converter.convertFromJson(json)).toThrow(InvalidDataException)
      expect(() => Converter.convertFromJson(json)).toThrow(fieldName)
      expect(() => Converter.convertFromJson(json)).not.toThrow("Mustermann")
      expect(() => Converter.convertFromJson(json)).not.toThrow("4711")
    })
  })

  test("ConvertFromCompressedJsonWrongFieldTypeTest", () => {
    const json = compressedEcgJson()
    const parsedJson = JSON.parse(json)
    const channelNoNumber = json.replace("\"channel\":1", "\"channel\":\"x\"")
    const channelNegative = json.replace("\"channel\":1", "\"channel\":-1")
    const twoSensorTypes = json.replace("\"electrocardiogram\":{", "\"accelerometer\":{\"type\":\"TYPE_X_COORDINATE\"},\"electrocardiogram\":{")
    const intValueNoInteger = json.replace("[\"1\",\"1\",\"1\"]", "[1.5,1,1]")
    // every sensor is checked, also the last of many
    const sensors = Array.from({ length: 20 }, () => parsedJson.sensors[0])
    const manySensors = JSON.stringify({ ...parsedJson, sensors })
    const lastSensorWrong = JSON.stringify({ ...parsedJson, sensors: [...sensors.slice(0, 19), { ...sensors[19], electrocardiogram: { channel: "x" } }] })
    for (const changedJson of [channelNoNumber, channelNegative, twoSensorTypes, intValueNoInteger]) {
      expect(changedJson).not.toBe(json)
    }

    expect(Converter.convertFromJson(manySensors).sensors.length).toBe(20)
    expect(() => Converter.convertFromJson(channelNoNumber)).toThrow(InvalidDataException)
    expect(() => Converter.convertFromJson(channelNegative)).toThrow(InvalidDataException)
    expect(() => Converter.convertFromJson(twoSensorTypes)).toThrow(InvalidDataException)
    expect(() => Converter.convertFromJson(intValueNoInteger)).toThrow(InvalidDataException)
    expect(() => Converter.convertFromJson(lastSensorWrong)).toThrow(InvalidDataException)
  })

  test("ConvertFromDecompressedJsonTwoSensorTypesTest", () => {
    // a sensor has exactly one sensor type and a photoplethysmograph exactly one light
    const twoSensorTypes = JSON.stringify({
      timestamps: [10, 20, 30],
      sensors: [{ valuesType: "intValuesContainer", values: [1, 2, 3], accelerometer: { type: "X_COORDINATE" }, electrocardiogram: { channel: 1 } }]
    })
    const twoLights = JSON.stringify({
      timestamps: [10, 20, 30],
      sensors: [{ valuesType: "intValuesContainer", values: [1, 2, 3], photoplethysmograph: { color: "GREEN", wavelengthNm: 530 } }]
    })
    expect(() => Converter.convertFromJson(twoSensorTypes)).toThrow(InvalidDataException)
    expect(() => Converter.convertFromJson(twoLights)).toThrow(InvalidDataException)
  })

  test("ConvertFromJsonUnsafeIntegerTest", () => {
    // JSON.parse reads integers as number; integers outside of the safe range are rejected
    const decompressedJson = "{\"timestamps\": [10, 20], \"sensors\": [{\"valuesType\": \"intValuesContainer\", \"values\": [9223372036854775807, 0], \"electrocardiogram\": {\"channel\": 1}}]}"
    expect(() => Converter.convertFromJson(decompressedJson)).toThrow(WrongValueException)

    // protobuf JSON writes 64-bit integers as strings
    const compressedJson = compressedEcgJson().replace("[\"1\",\"1\",\"1\"]", "[\"9223372036854775807\",\"1\",\"1\"]")
    expect(compressedJson).toContain("9223372036854775807")
    expect(() => Converter.convertFromJson(compressedJson)).toThrow(WrongValueException)

    // the library recognizes the values itself and does not depend on an error text of protobuf-ts:
    // as number, beyond 64 bit, in the first unix timestamp, and under the field names of the proto file
    const json = compressedEcgJson()
    const unsafeJsons = [
      json.replace("[\"1\",\"1\",\"1\"]", "[9223372036854775807,1,1]"),
      json.replace("[\"1\",\"1\",\"1\"]", "[\"-9007199254740992\",\"1\",\"1\"]"),
      json.replace("[\"1\",\"1\",\"1\"]", "[\"99999999999999999999999999\",\"1\",\"1\"]"),
      json.replace("\"firstUnixTimestampMs\":\"10\"", "\"firstUnixTimestampMs\":\"9007199254740992\""),
      json.replace("\"firstUnixTimestampMs\":\"10\"", "\"first_unix_timestamp_ms\":9007199254740992")
        .replace("compressedTimestampsContainer", "compressed_timestamps_container")
    ]
    unsafeJsons.forEach(unsafeJson => {
      expect(unsafeJson).not.toBe(json)
      expect(() => Converter.convertFromJson(unsafeJson)).toThrow(WrongValueException)
    })

    // the largest safe integer is read; a text that is no integer is a structural error
    const maxJson = json.replace("\"firstUnixTimestampMs\":\"10\"", "\"firstUnixTimestampMs\":\"9007199254740000\"")
    expect(Converter.convertFromJson(maxJson).compressedTimestampsContainer!.firstUnixTimestampMs).toBe(9007199254740000)
    expect(() => Converter.convertFromJson(json.replace("[\"1\",\"1\",\"1\"]", "[\"abc\",\"1\",\"1\"]"))).toThrow(InvalidDataException)
  })
})
