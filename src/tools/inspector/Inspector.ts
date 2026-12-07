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
  Sensor,
  Version
} from "@/ProtobufDefinitions"
import { UnixTimestamp } from "@/models/UnixTimestamp"
import { Data } from "@/models/Data"
import { InvalidDataException, UnsupportedVersionException, WrongValueException } from "@/Exception"
import { PcoreVersion } from "@generated/pcoreVersion"
import { TimestampsCompressor } from "@/compress/TimestampsCompressor"
import {
  getAccelerometerChannel,
  getAccelerometerType,
  getDoubleValues,
  getElectrocardiogramChannel,
  getIntValues,
  getPhotoplethysmographChannel,
  getPhotoplethysmographColor,
  getPhotoplethysmographWavelength,
  getValues
} from "@/util/SensorAccessors"

const UINT32_MAX = 4294967295
const INT32_MIN = -2147483648
const INT32_MAX = 2147483647
const MIN_TIMEZONE_OFFSET_MIN = -720
const MAX_TIMEZONE_OFFSET_MIN = 840
const MIN_PHOTOPLETHYSMOGRAPH_WAVELENGTH_NM = 350
const MAX_PHOTOPLETHYSMOGRAPH_WAVELENGTH_NM = 1000
const MAX_ELECTROCARDIOGRAM_CHANNEL = 22
// Data without version and data of version 0.0.0 counts as data of this version, since such files of version 2.0.0 exist
const VERSION_OF_DATA_WITHOUT_VERSION: Version = { major: 2, minor: 0, patch: 0 }

/**
 * The sensor type of a sensor: a photoplethysmograph, an accelerometer, an electrocardiogram or none.
 * Derived from the generated protobuf type, so that further sensor types of the specification are included automatically.
 */
export type SensorType = Sensor["type"]

/**
 * Utility class for inspecting compressed data without full decompression, and for validating data.
 *
 * The `get...` methods expect valid compressed data and do not validate it themselves, so that they stay cheap.
 * Data returned by `PcoreFile.readPcoreBinary` and `PcoreFile.decodePcoreBinary` (unless their validation was switched off), `Converter.convertFromJson`
 * and `DataCompressor.compress` is valid.
 * A `DataPb` object from any other source has to be checked with `Inspector.validateCompressed` first;
 * for invalid data the results of the `get...` methods are meaningless.
 */
export class Inspector {
  /**
   * Returns the first Unix timestamp in the compressed data.
   * @param dataPb Compressed data protobuf object
   * @returns First Unix timestamp in milliseconds, or 0 if there is no timestamps container
   */
  static getFirstUnixTimestamp(dataPb: DataPb): UnixTimestamp {
    if (dataPb.compressedTimestampsContainer === undefined) {
      return 0
    }
    return dataPb.compressedTimestampsContainer.firstUnixTimestampMs
  }

  /**
   * Returns the last Unix timestamp in the compressed data.
   * @param dataPb Compressed data protobuf object, valid as described for the class
   * @returns Last Unix timestamp in milliseconds, 0 if there is no timestamps container,
   *          or the first Unix timestamp if the container holds no sections
   */
  static getLastUnixTimestamp(dataPb: DataPb): UnixTimestamp {
    if (dataPb.compressedTimestampsContainer === undefined) {
      return 0
    }

    const { firstUnixTimestampMs, outerSectionsDurationsMs, innerSectionsDurationsMs, sectionsSizes } = dataPb.compressedTimestampsContainer
    const numberOfSections = sectionsSizes.length
    if (numberOfSections === 0) {
      return firstUnixTimestampMs
    }

    let lastUnixTimestamp = firstUnixTimestampMs
    for (let i = 1; i < numberOfSections; i++) {
      lastUnixTimestamp += outerSectionsDurationsMs[i]
    }
    lastUnixTimestamp += innerSectionsDurationsMs[numberOfSections - 1] * (sectionsSizes[numberOfSections - 1] - 1)
    return lastUnixTimestamp
  }

  /**
   * Returns the number of compressed timestamp sections.
   * @param dataPb Compressed data protobuf object
   * @returns Number of timestamp sections
   */
  static getNumberOfSections(dataPb: DataPb): number {
    if (dataPb.compressedTimestampsContainer === undefined) {
      return 0
    }
    return dataPb.compressedTimestampsContainer.sectionsSizes.length
  }

  /**
   * Returns the number of sensor values (elements) in the compressed data.
   * Uses the first sensor for inspection.
   * @param dataPb Compressed data protobuf object
   * @returns Number of sensor data elements
   */
  static getNumberOfElements(dataPb: DataPb): number {
    if (dataPb.sensors.length === 0) {
      return 0
    }
    return getValues(dataPb.sensors[0])?.length ?? 0
  }

  /**
   * Returns a list of all containing sensors types in the compressed data.
   * @param dataPb Compressed data protobuf object
   * @returns List of SensorType
   */
  static getSensorTypes(dataPb: DataPb): SensorType[] {
    return dataPb.sensors.map(sensor => sensor.type)
  }

  /**
   * Validates decompressed data before compression.
   *
   * The rules are the version rule and the compression validation rules of the Pcore specification
   * and are checked in the order given there, the version rule first. In addition, every integer
   * (timestamps, integer values and their differences) must be a safe JavaScript integer
   * (`Number.isSafeInteger`), because this library stores 64-bit integers as `number`, and the
   * integer fields of the metadata and the sensor types must be integers of their protobuf type.
   *
   * @param data - The `Data` object to validate.
   * @throws {UnsupportedVersionException} If the `pcoreVersion` of the data is newer than the version of the
   *                                       specification that this library implements, or of another major version.
   * @throws {InvalidDataException} If the data is structurally inconsistent.
   * @throws {WrongValueException} If a single value is outside of its allowed range.
   */
  static validateDecompressed(data: Data) {
    // Version rule: the pcore_version of the data is supported. Checked before all other rules.
    // The min_reader_version of the data is not considered when compressing.
    Inspector.checkVersionSupported(data.metadata?.pcoreVersion, "Inspector.validateDecompressed")

    const timestamps = data.timestamps
    const numberOfUnixTimestamps = timestamps.length

    // Rule 1: at least one unix timestamp and at least one sensor
    if (numberOfUnixTimestamps === 0 || data.sensors.length === 0) {
      throw new InvalidDataException("Inspector.validateDecompressed", "Data must hold at least one unix timestamp and at least one sensor")
    }

    // Rule 2: every sensor has as many values as there are unix timestamps
    data.sensors.forEach(sensor => {
      if ((getValues(sensor)?.length ?? 0) !== numberOfUnixTimestamps) {
        throw new InvalidDataException("Inspector.validateDecompressed", "Number of unix timestamps should be equal to the number of data points")
      }
    })

    // Rule 3: unix timestamps are strictly increasing
    for (let i = 1; i < numberOfUnixTimestamps; i++) {
      if (!(timestamps[i] > timestamps[i - 1])) {
        throw new InvalidDataException("Inspector.validateDecompressed", "Unix timestamps must be strictly increasing")
      }
    }

    // Rule 4: no unix timestamp is negative (and, JavaScript-specific, every timestamp is a safe integer)
    timestamps.forEach(timestamp => {
      if (timestamp < 0) {
        throw new WrongValueException("Inspector.validateDecompressed", "Unix timestamps must not be negative")
      }
      if (!Number.isSafeInteger(timestamp)) {
        throw new WrongValueException("Inspector.validateDecompressed", "Unix timestamps must be safe integers")
      }
    })

    // Rule 5: every resulting inner and outer section duration fits into uint32.
    // The sections are taken from the compressor, so that the formula of the spec exists only once; they are only visited
    // and not stored.
    TimestampsCompressor.forEachSection(timestamps, (_sectionSize, outerSectionDurationMs, innerSectionDurationMs) => {
      if (outerSectionDurationMs > UINT32_MAX || innerSectionDurationMs > UINT32_MAX) {
        throw new WrongValueException("Inspector.validateDecompressed", "Section durations must fit into uint32")
      }
    })

    // Rule 6: every integer value difference (and the first value) fits into int64.
    // JavaScript-specific: values and differences must be safe integers, which is the stricter limit.
    data.sensors.forEach(sensor => {
      const values = getIntValues(sensor)
      if (values !== undefined) {
        for (let i = 0; i < values.length; i++) {
          const difference = i === 0 ? values[0] : values[i] - values[i - 1]
          if (!Number.isSafeInteger(values[i]) || !Number.isSafeInteger(difference)) {
            throw new WrongValueException("Inspector.validateDecompressed", "Integer values and their differences must be safe integers")
          }
        }
      }
    })

    // Rule 7: every double value is finite
    data.sensors.forEach(Inspector.checkDoubleValuesFinite)

    // Rule 8: timezone offset is between -720 and 840
    Inspector.checkTimezoneOffset(data.metadata?.timezoneOffsetMin)

    // JavaScript-specific: the version numbers are uint32 in protobuf
    Inspector.checkVersionNumbers([data.metadata?.pcoreVersion, data.metadata?.minReaderVersion, data.metadata?.device?.firmwareVersion])

    // Rule 9: every sensor has a sensor type set
    data.sensors.forEach(sensor => {
      if (sensor.type.oneofKind === undefined) {
        throw new InvalidDataException("Inspector.validateDecompressed", "Every sensor must be a photoplethysmograph, accelerometer or electrocardiogram")
      }
    })

    // Rule 10: no two sensors have the same identification
    const sensorIdentifications = new Set<string>()
    data.sensors.forEach(sensor => {
      const sensorIdentification = Inspector.getSensorIdentification(sensor)
      if (sensorIdentifications.has(sensorIdentification)) {
        throw new InvalidDataException("Inspector.validateDecompressed", `Sensor identification must be unique: ${sensorIdentification}`)
      }
      sensorIdentifications.add(sensorIdentification)
    })

    // Rule 11: every photoplethysmograph has a light set
    data.sensors.forEach(Inspector.checkPhotoplethysmographLight)

    // Rule 12: every sensor type has allowed values
    data.sensors.forEach(Inspector.checkSensorTypeValues)
  }

  /**
   * Validates compressed data before decompression.
   *
   * The rules are the version rule and the decompression validation rules of the Pcore specification
   * and are checked in the order given there, the version rule first. Sensor types and the uniqueness of sensor identifications are
   * intentionally not checked, so that files written before the `channel` fields existed can be read.
   * In addition, every decompressed integer (timestamps and integer values) must be a safe
   * JavaScript integer (`Number.isSafeInteger`), because this library stores 64-bit integers as `number`,
   * and the values of the timestamps container, the metadata and the sensor types must be
   * integers of their protobuf type.
   *
   * @param dataPb - The `DataPb` object to validate.
   * @throws {UnsupportedVersionException} If the data needs an implementation of a newer version of the
   *                                       specification than this library implements, or of another major version.
   * @throws {InvalidDataException} If the compressed structure is inconsistent.
   * @throws {WrongValueException} If a single value is outside of its allowed range.
   */
  static validateCompressed(dataPb: DataPb) {
    // Version rule: the minimum reader version of the data is supported. Checked before all other rules.
    // It is the min_reader_version; if that is not set, as in all data before version 2.2.0, the pcore_version.
    Inspector.checkVersionSupported(dataPb.metadata?.minReaderVersion ?? dataPb.metadata?.pcoreVersion, "Inspector.validateCompressed")

    const compressedTimestampsContainer = dataPb.compressedTimestampsContainer

    // Rule 1: compressed timestamps with at least one section and at least one sensor
    if (compressedTimestampsContainer === undefined || compressedTimestampsContainer.sectionsSizes.length === 0 || dataPb.sensors.length === 0) {
      throw new InvalidDataException("Inspector.validateCompressed", "Data must hold compressed timestamps with at least one section and at least one sensor")
    }

    const outerSectionsDurations = compressedTimestampsContainer.outerSectionsDurationsMs
    const innerSectionsDurations = compressedTimestampsContainer.innerSectionsDurationsMs
    const sectionsSizes = compressedTimestampsContainer.sectionsSizes
    const numberOfSections = sectionsSizes.length

    // Rule 2: the three vectors of the timestamps container have the same length
    if (outerSectionsDurations.length !== numberOfSections || innerSectionsDurations.length !== numberOfSections) {
      throw new InvalidDataException("Inspector.validateCompressed", "Vectors in compressed_timestamps_container must have the same length")
    }

    // JavaScript-specific: the values of the timestamps container are unsigned integers in protobuf, but number
    // also holds negative values and fractions, e.g. when the data is read from JSON. Rules 4 to 7 rely on it.
    const firstUnixTimestamp = compressedTimestampsContainer.firstUnixTimestampMs
    if (!Number.isSafeInteger(firstUnixTimestamp) || firstUnixTimestamp < 0 ||
      ![sectionsSizes, innerSectionsDurations, outerSectionsDurations].every(values => values.every(Inspector.isUint32))) {
      throw new WrongValueException("Inspector.validateCompressed", "Values in compressed_timestamps_container must be unsigned integers")
    }

    // Rule 3: every sensor has as many values as the sum of sections_sizes
    let numberOfUnixTimestamps = 0
    sectionsSizes.forEach(sectionSize => {
      numberOfUnixTimestamps += sectionSize
    })
    dataPb.sensors.forEach(sensor => {
      if ((getValues(sensor)?.length ?? 0) !== numberOfUnixTimestamps) {
        throw new InvalidDataException("Inspector.validateCompressed", "Number of unix timestamps should be equal to the number of data points")
      }
    })

    // Rule 4: all sections sizes are greater than 0
    sectionsSizes.forEach(sectionSize => {
      if (!(sectionSize > 0)) {
        throw new InvalidDataException("Inspector.validateCompressed", "Any value in sections_sizes must be greater than 0")
      }
    })

    // Rule 5: the first outer section duration is 0
    if (outerSectionsDurations[0] !== 0) {
      throw new InvalidDataException("Inspector.validateCompressed", "First value in outer_sections_durations_ms must always be 0")
    }

    // Rule 6: sections do not overlap, i.e. every other outer section duration is greater than
    // the duration covered by the previous section
    for (let i = 1; i < numberOfSections; i++) {
      if (!(outerSectionsDurations[i] > (sectionsSizes[i - 1] - 1) * innerSectionsDurations[i - 1])) {
        throw new InvalidDataException("Inspector.validateCompressed", "Sections in compressed_timestamps_container must not overlap")
      }
    }

    // Rule 7: an inner section duration is 0 if and only if its section consists of a single timestamp
    for (let i = 0; i < numberOfSections; i++) {
      if ((innerSectionsDurations[i] === 0) !== (sectionsSizes[i] === 1)) {
        throw new InvalidDataException("Inspector.validateCompressed", "inner_sections_durations_ms must be 0 exactly for sections with a single timestamp")
      }
    }

    // JavaScript-specific: every decompressed unix timestamp is a safe integer.
    // The timestamps are strictly increasing (rules 5 to 7) and the first one is a safe integer (see above),
    // so checking the last one is sufficient.
    if (!Number.isSafeInteger(Inspector.getLastUnixTimestamp(dataPb))) {
      throw new WrongValueException("Inspector.validateCompressed", "Decompressed unix timestamps must be safe integers")
    }

    // Rule 8: every decompressed integer value fits into int64.
    // JavaScript-specific: differences and decompressed values must be safe integers, which is the stricter limit.
    dataPb.sensors.forEach(sensor => {
      const differences = getIntValues(sensor)
      if (differences !== undefined) {
        let value = 0
        differences.forEach(difference => {
          value += difference
          if (!Number.isSafeInteger(difference) || !Number.isSafeInteger(value)) {
            throw new WrongValueException("Inspector.validateCompressed", "Decompressed integer values must be safe integers")
          }
        })
      }
    })

    // Rule 9: every double value is finite
    dataPb.sensors.forEach(Inspector.checkDoubleValuesFinite)

    // Rule 10: timezone offset is between -720 and 840
    Inspector.checkTimezoneOffset(dataPb.metadata?.timezoneOffsetMin)

    // JavaScript-specific: the version numbers are uint32 in protobuf
    Inspector.checkVersionNumbers([dataPb.metadata?.pcoreVersion, dataPb.metadata?.minReaderVersion, dataPb.metadata?.device?.firmwareVersion])

    // Rule 11: every photoplethysmograph has a light set
    dataPb.sensors.forEach(Inspector.checkPhotoplethysmographLight)

    // Rule 12: every sensor type that is set has allowed values
    dataPb.sensors.forEach(Inspector.checkSensorTypeValues)
  }

  /**
   * Tells whether a number is a value of the protobuf type uint32. JavaScript-specific: the type `number`
   * also holds negative values, fractions and NaN, which cannot be written as uint32.
   */
  private static isUint32(value: number | undefined): boolean {
    return Number.isInteger(value) && 0 <= (value as number) && (value as number) <= UINT32_MAX
  }

  /**
   * Tells whether a number is a value of the protobuf type int32, which is also the type of enum values.
   */
  private static isInt32(value: number): boolean {
    return Number.isInteger(value) && INT32_MIN <= value && value <= INT32_MAX
  }

  private static checkDoubleValuesFinite(sensor: Sensor) {
    getDoubleValues(sensor)?.forEach(value => {
      if (!Number.isFinite(value)) {
        throw new WrongValueException("Inspector.checkDoubleValuesFinite", "Double values must be finite")
      }
    })
  }

  private static checkPhotoplethysmographLight(sensor: Sensor) {
    // the channel is defined for every photoplethysmograph, so it tells whether the sensor is one
    const isPhotoplethysmograph = getPhotoplethysmographChannel(sensor) !== undefined
    if (isPhotoplethysmograph && getPhotoplethysmographColor(sensor) === undefined && getPhotoplethysmographWavelength(sensor) === undefined) {
      throw new InvalidDataException("Inspector.checkPhotoplethysmographLight", "Photoplethysmograph light must be color or wavelengthNm")
    }
  }

  /**
   * Checks the allowed values of a sensor type as defined in the section "Allowed sensor values"
   * of the Pcore specification. Sensors without sensor type are not checked.
   */
  private static checkSensorTypeValues(sensor: Sensor) {
    const color = getPhotoplethysmographColor(sensor)
    if (color !== undefined && ![Color.RED, Color.GREEN, Color.BLUE].includes(color)) {
      throw new WrongValueException("Inspector.checkSensorTypeValues", "Photoplethysmograph color should be RED, GREEN or BLUE")
    }
    const wavelengthNm = getPhotoplethysmographWavelength(sensor)
    if (wavelengthNm !== undefined && (wavelengthNm < MIN_PHOTOPLETHYSMOGRAPH_WAVELENGTH_NM || wavelengthNm > MAX_PHOTOPLETHYSMOGRAPH_WAVELENGTH_NM)) {
      throw new WrongValueException("Inspector.checkSensorTypeValues", "Photoplethysmograph wavelength should be between 350 and 1000")
    }
    if (getAccelerometerType(sensor) === AccelerometerType.UNSPECIFIED) {
      throw new WrongValueException("Inspector.checkSensorTypeValues", "Accelerometer type must not be UNSPECIFIED")
    }
    const electrocardiogramChannel = getElectrocardiogramChannel(sensor)
    if (electrocardiogramChannel !== undefined && electrocardiogramChannel > MAX_ELECTROCARDIOGRAM_CHANNEL) {
      throw new WrongValueException("Inspector.checkSensorTypeValues", "Electrocardiogram channel should be smaller or equal to 22")
    }

    // JavaScript-specific: number is not limited to the protobuf types of these fields (uint32 and enum),
    // so e.g. a channel of -1 or 1.5 would pass the rules above and fail when the binary is written
    const channel = getPhotoplethysmographChannel(sensor) ?? getAccelerometerChannel(sensor) ?? electrocardiogramChannel
    if (sensor.type.oneofKind !== undefined && !Inspector.isUint32(channel)) {
      throw new WrongValueException("Inspector.checkSensorTypeValues", "Sensor channel must be an unsigned 32-bit integer")
    }
    if (wavelengthNm !== undefined && !Number.isInteger(wavelengthNm)) {
      throw new WrongValueException("Inspector.checkSensorTypeValues", "Photoplethysmograph wavelength must be an integer")
    }
    const accelerometerType = getAccelerometerType(sensor)
    if (accelerometerType !== undefined && !Inspector.isInt32(accelerometerType)) {
      throw new WrongValueException("Inspector.checkSensorTypeValues", "Accelerometer type must be an integer")
    }
  }

  private static checkTimezoneOffset(timezoneOffsetMin: number | undefined) {
    if (timezoneOffsetMin === undefined) {
      return
    }
    // JavaScript-specific: the offset is an integer in protobuf, so fractions and NaN are rejected as well
    if (!Number.isInteger(timezoneOffsetMin) || timezoneOffsetMin < MIN_TIMEZONE_OFFSET_MIN || timezoneOffsetMin > MAX_TIMEZONE_OFFSET_MIN) {
      throw new WrongValueException("Inspector.checkTimezoneOffset", "TimezoneOffset must be an integer between -720 and 840")
    }
  }

  private static checkVersionNumbers(versions: (Version | undefined)[]) {
    versions.forEach(version => {
      if (version !== undefined && ![version.major, version.minor, version.patch].every(Inspector.isUint32)) {
        throw new WrongValueException("Inspector.checkVersionNumbers", "Version numbers must be unsigned 32-bit integers")
      }
    })
  }

  /**
   * Checks the version rule of the Pcore specification for the version of the data that decides:
   * the `pcore_version` when compressing, the minimum reader version when decompressing.
   * @throws {UnsupportedVersionException} If this library does not support the version.
   */
  private static checkVersionSupported(dataVersion: Version | undefined, functionName: string) {
    // JavaScript-specific: the rule compares numbers that are uint32 in protobuf, so they are checked before it
    Inspector.checkVersionNumbers([dataVersion])
    if (Inspector.isUnsupportedVersion(dataVersion)) {
      throw new UnsupportedVersionException(functionName, "The data needs an implementation of a newer version of the Pcore specification " +
        `or of another major version; this library implements version ${PcoreVersion.major}.${PcoreVersion.minor}`)
    }
  }

  /**
   * `IsUnsupportedVersion` of the Pcore specification: a version is supported if it has the same major number
   * and not a higher minor number than the version that this library implements. The patch number is not compared.
   * A version that is not set or 0.0.0 counts as version 2.0.0.
   */
  private static isUnsupportedVersion(dataVersion: Version | undefined): boolean {
    let version = dataVersion
    if (version === undefined || (version.major === 0 && version.minor === 0 && version.patch === 0)) {
      version = VERSION_OF_DATA_WITHOUT_VERSION
    }
    if (version.major !== PcoreVersion.major) {
      return true
    }
    return version.minor > PcoreVersion.minor
  }

  /**
   * Returns a key that identifies a sensor by its type message including all of its fields,
   * as defined in the section "Sensor identification" of the Pcore specification.
   */
  private static getSensorIdentification(sensor: Sensor): string {
    switch (sensor.type.oneofKind) {
      case "photoplethysmograph": {
        return `photoplethysmograph(color=${getPhotoplethysmographColor(sensor)}, wavelengthNm=${getPhotoplethysmographWavelength(sensor)}, channel=${getPhotoplethysmographChannel(sensor)})`
      }
      case "accelerometer": {
        return `accelerometer(type=${getAccelerometerType(sensor)}, channel=${getAccelerometerChannel(sensor)})`
      }
      case "electrocardiogram": {
        return `electrocardiogram(channel=${getElectrocardiogramChannel(sensor)})`
      }
      default: {
        /* istanbul ignore next */
        // unreachable since rule 9 rejects sensors without type before
        return "undefined"
      }
    }
  }
}
