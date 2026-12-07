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

import { MetadataBuilder } from "@/builder/MetadataBuilder"
import { MinReaderVersion, PcoreVersion } from "@generated/pcoreVersion"
import { MetadataCompressor } from "@/compress/MetadataCompressor"

// The spec test cases do not cover the metadata, so these tests have no spec counterpart.
describe("MetadataCompressorTest", () => {
  test("SetsCurrentPcoreVersionTest", () => {
    const metaData = new MetadataBuilder()
      .withTimezoneOffset(400)
      .withDeviceId("123")
      .withDeviceName("ABC")
      .withDeviceManufacturer("XYZ")
      .withDeviceFirmwareVersion(3, 4, 1)
      .build()

    const compressed = MetadataCompressor.compress(metaData)

    expect(compressed.pcoreVersion?.major).toBe(PcoreVersion.major)
    expect(compressed.pcoreVersion?.minor).toBe(PcoreVersion.minor)
    expect(compressed.pcoreVersion?.patch).toBe(PcoreVersion.patch)

    expect(compressed.device?.name).toBe("ABC")
    expect(compressed.device?.manufacturer).toBe("XYZ")
    expect(compressed.device?.id).toBe("123")

    expect(compressed.device?.firmwareVersion?.major).toBe(3)
    expect(compressed.device?.firmwareVersion?.minor).toBe(4)
    expect(compressed.device?.firmwareVersion?.patch).toBe(1)
  })

  test("OverwritesOutdatedPcoreVersionTest", () => {
    // the MetadataBuilder already sets the current version, so only an input with another version shows that the compressor sets it
    const metadata = new MetadataBuilder().withTimezoneOffset(60).build()
    metadata.pcoreVersion = { major: 1, minor: 0, patch: 0 }

    const compressed = MetadataCompressor.compress(metadata)

    expect(compressed.pcoreVersion).toEqual({ major: PcoreVersion.major, minor: PcoreVersion.minor, patch: PcoreVersion.patch })
    expect(compressed.timezoneOffsetMin).toBe(60)
    // the input is not changed
    expect(metadata.pcoreVersion).toEqual({ major: 1, minor: 0, patch: 0 })
  })

  test("OverwritesMinReaderVersionTest", () => {
    // the minimum reader version belongs to the version that is written, whatever the input contained there
    const metadata = new MetadataBuilder().withTimezoneOffset(60).build()
    metadata.minReaderVersion = { major: 9, minor: 8, patch: 7 }

    const compressed = MetadataCompressor.compress(metadata)

    expect(compressed.minReaderVersion).toEqual({ major: MinReaderVersion.major, minor: MinReaderVersion.minor, patch: MinReaderVersion.patch })
    // the input is not changed
    expect(metadata.minReaderVersion).toEqual({ major: 9, minor: 8, patch: 7 })
  })

  test("MinReaderVersionTest", () => {
    // every implementation of the same major version up to the implemented one reads what this library writes;
    // the patch number is written as 0, as the specification says
    expect(MinReaderVersion.major).toBe(PcoreVersion.major)
    expect(MinReaderVersion.minor).toBeLessThanOrEqual(PcoreVersion.minor)
    expect(MinReaderVersion.patch).toBe(0)
  })

  test("SetsPcoreVersionWithoutVersionTest", () => {
    const compressed = MetadataCompressor.compress({ timezoneOffsetMin: 0 })

    expect(compressed.pcoreVersion).toEqual({ major: PcoreVersion.major, minor: PcoreVersion.minor, patch: PcoreVersion.patch })
    expect(compressed.minReaderVersion).toEqual({ major: MinReaderVersion.major, minor: MinReaderVersion.minor, patch: MinReaderVersion.patch })
    // without metadata the result holds the versions as well
    expect(MetadataCompressor.compress()).toEqual({ timezoneOffsetMin: 0, pcoreVersion: compressed.pcoreVersion, minReaderVersion: compressed.minReaderVersion })
  })
})
