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

import { MetadataBuilder } from "@/index"
import { MinReaderVersion, PcoreVersion } from "@generated/pcoreVersion"

describe("MetadataBuilderTest", () => {
  test("WithoutDeviceTest", () => {
    const metadata = new MetadataBuilder().withTimezoneOffset(60).build()

    expect(metadata.device).toBeUndefined()
    expect(metadata.timezoneOffsetMin).toBe(60)
    // the versions that this library writes when compressing
    expect(metadata.pcoreVersion).toEqual({ major: PcoreVersion.major, minor: PcoreVersion.minor, patch: PcoreVersion.patch })
    expect(metadata.minReaderVersion).toEqual({ major: MinReaderVersion.major, minor: MinReaderVersion.minor, patch: MinReaderVersion.patch })
  })

  test("WithDeviceNameOnlyTest", () => {
    const metadata = new MetadataBuilder().withDeviceName("Name").build()

    expect(metadata.device?.name).toBe("Name")
    expect(metadata.device?.firmwareVersion).toEqual({ major: 0, minor: 0, patch: 0 })
  })

  test("WithDeviceFirmwareVersionOnlyTest", () => {
    const metadata = new MetadataBuilder().withDeviceFirmwareVersion(1, 2, 3).build()

    expect(metadata.device?.firmwareVersion).toEqual({ major: 1, minor: 2, patch: 3 })
  })

  test("BuildReturnsCopyTest", () => {
    const builder = new MetadataBuilder().withDeviceName("A")
    const metadataA = builder.build()
    const metadataB = builder.withDeviceName("B").build()

    expect(metadataA).not.toBe(metadataB)
    expect(metadataA.device?.name).toBe("A")
    expect(metadataB.device?.name).toBe("B")
  })
})
