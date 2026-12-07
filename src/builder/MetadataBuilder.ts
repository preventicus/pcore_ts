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

import { Device, Metadata, Version } from "@/ProtobufDefinitions"
import { MinReaderVersion, PcoreVersion } from "@generated/pcoreVersion"

/**
 * A builder class to create and configure a Metadata object.
 */
export class MetadataBuilder {
  private readonly metadata: Metadata
  private readonly device: Device
  private readonly deviceFirmwareVersion: Version
  private readonly pcoreVersion: Version
  private readonly minReaderVersion: Version
  private hasDevice = false

  /**
   * Initializes a new instance of the MetadataBuilder.
   * Sets up default device and version structures. The versions are those that this library writes when compressing:
   * the implemented version of the Pcore specification and its minimum reader version.
   */
  constructor() {
    this.device = Device.create()
    this.metadata = Metadata.create()
    this.deviceFirmwareVersion = Version.create()
    this.pcoreVersion = Version.create(PcoreVersion)
    this.minReaderVersion = Version.create(MinReaderVersion)
  }

  /**
   * Sets the timezone offset (in minutes).
   * @param offsetMin - Timezone offset in minutes from UTC.
   * @returns The current builder instance for method chaining.
   */
  withTimezoneOffset(offsetMin: number): this {
    this.metadata.timezoneOffsetMin = offsetMin
    return this
  }

  /**
   * Sets the device name.
   * @param name - The name of the device.
   * @returns The current builder instance for method chaining.
   */
  withDeviceName(name: string): this {
    this.hasDevice = true
    this.device.name = name
    return this
  }

  /**
   * Sets the device ID.
   * @param id - The identifier of the device.
   * @returns The current builder instance for method chaining.
   */
  withDeviceId(id: string): this {
    this.hasDevice = true
    this.device.id = id
    return this
  }

  /**
   * Sets the device manufacturer.
   * @param manufacturer - The name of the device manufacturer.
   * @returns The current builder instance for method chaining.
   */
  withDeviceManufacturer(manufacturer: string): this {
    this.hasDevice = true
    this.device.manufacturer = manufacturer
    return this
  }

  /**
   * Sets the device firmware version.
   * @param major - Major version number.
   * @param minor - Minor version number.
   * @param patch - Patch version number.
   * @returns The current builder instance for method chaining.
   */
  withDeviceFirmwareVersion(major: number, minor: number, patch: number): this {
    this.hasDevice = true
    this.deviceFirmwareVersion.major = major
    this.deviceFirmwareVersion.minor = minor
    this.deviceFirmwareVersion.patch = patch
    return this
  }

  /**
   * Finalizes and returns the constructed Metadata object.
   * The device is only set if at least one device property was given.
   * The returned object is a copy, so later changes to the builder do not affect it.
   * @returns A fully constructed Metadata object.
   */
  build(): Metadata {
    if (this.hasDevice) {
      this.device.firmwareVersion = this.deviceFirmwareVersion
      this.metadata.device = this.device
    }
    this.metadata.pcoreVersion = this.pcoreVersion
    this.metadata.minReaderVersion = this.minReaderVersion
    return structuredClone(this.metadata)
  }
}
