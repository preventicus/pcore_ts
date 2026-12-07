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
import * as nodePath from "path"
import { AccelerometerType, Color, Sensor, Version } from "@/ProtobufDefinitions"
import { DataDecompressor, InvalidDataException, PcoreFile, SensorBuilder, UnsupportedVersionException, WrongValueException } from "@/index"

// The file tests of the specification: unittest/decompression/decompressionFiles.json with the binary files of
// unittest/files/. The *.pcore file is the only exchange format, so every implementation must read exactly these files.
// scripts/generate-proto.sh copies both from the tag in .pcore-version to tests/spec/; they are never edited here.
// The test names are those of the spec, taken from the JSON file.

interface VersionNumbers {
  major: number
  minor: number
  patch: number
}

interface SpecSensor {
  photoplethysmograph?: { color?: string, wavelength_nm?: number, channel?: number }
  accelerometer?: { type: string, channel?: number }
  electrocardiogram?: { channel: number }
  int_values?: number[]
  double_values?: number[]
}

interface SpecFileTest {
  name: string
  operation: string
  input: { file: string }
  expected?: {
    unix_timestamps: number[]
    sensors: SpecSensor[]
    timezone_offset_min?: number
    // null means that the version must not be set in the result
    pcore_version: VersionNumbers | null
    min_reader_version: VersionNumbers | null
  }
  expected_error?: string
}

const specDirectory = nodePath.join(__dirname, "../spec")
const specTests: SpecFileTest[] = JSON.parse(fs.readFileSync(nodePath.join(specDirectory, "decompression/decompressionFiles.json"), "utf8")).tests

const exceptions = { InvalidDataException, WrongValueException, UnsupportedVersionException }

// the sensor as the spec describes it; a channel that is not listed is 0
function buildSensor(specSensor: SpecSensor): Sensor {
  const builder = new SensorBuilder()
  if (specSensor.int_values !== undefined) {
    builder.withIntValues(specSensor.int_values)
  }
  if (specSensor.double_values !== undefined) {
    builder.withDoubleValues(specSensor.double_values)
  }
  const { photoplethysmograph, accelerometer, electrocardiogram } = specSensor
  if (photoplethysmograph?.color !== undefined) {
    builder.withPhotoplethysmographColor(Color[photoplethysmograph.color.replace("COLOR_", "") as keyof typeof Color], photoplethysmograph.channel)
  }
  if (photoplethysmograph?.wavelength_nm !== undefined) {
    builder.withPhotoplethysmographWavelength(photoplethysmograph.wavelength_nm, photoplethysmograph.channel)
  }
  if (accelerometer !== undefined) {
    builder.withAccelerometerType(AccelerometerType[accelerometer.type.replace("TYPE_", "") as keyof typeof AccelerometerType], accelerometer.channel)
  }
  if (electrocardiogram !== undefined) {
    builder.withElectrocardiogramChannel(electrocardiogram.channel)
  }
  return builder.build()
}

function expectVersion(version: Version | undefined, expectedVersion: VersionNumbers | null) {
  if (expectedVersion === null) {
    expect(version).toBeUndefined()
  } else {
    expect(version).toEqual(expectedVersion)
  }
}

describe("DecompressionFilesTest", () => {
  test.each(specTests)("$name", specTest => {
    expect(specTest.operation).toBe("read_file")
    // read_file reads the bytes of the file and decompresses them, with all rules for reading
    const readFile = () => DataDecompressor.decompress(PcoreFile.readPcoreBinary(nodePath.join(specDirectory, specTest.input.file)))

    if (specTest.expected === undefined) {
      expect(readFile).toThrow(exceptions[specTest.expected_error as keyof typeof exceptions])
      return
    }

    const data = readFile()
    expect(data.timestamps).toEqual(specTest.expected.unix_timestamps)
    expect(data.sensors).toEqual(specTest.expected.sensors.map(buildSensor))
    if (specTest.expected.timezone_offset_min !== undefined) {
      expect(data.metadata?.timezoneOffsetMin).toBe(specTest.expected.timezone_offset_min)
    }
    expectVersion(data.metadata?.pcoreVersion, specTest.expected.pcore_version)
    expectVersion(data.metadata?.minReaderVersion, specTest.expected.min_reader_version)
  })

  test("AllSpecFilesHaveATestTest", () => {
    // no spec counterpart: guards the copy in tests/spec/, so that a file without a test case or a missing file is noticed
    const files = fs.readdirSync(nodePath.join(specDirectory, "files")).map(file => `files/${file}`).sort()
    expect(specTests.map(specTest => specTest.input.file).sort()).toEqual(files)
    expect(files.length).toBeGreaterThan(0)
  })

  test("ErrorTypeOfEveryTestIsKnownTest", () => {
    // no spec counterpart: an expected_error that this library does not know would make toThrow(undefined) accept any error
    specTests.filter(specTest => specTest.expected === undefined).forEach(specTest => {
      expect(Object.keys(exceptions)).toContain(specTest.expected_error)
    })
  })
})
