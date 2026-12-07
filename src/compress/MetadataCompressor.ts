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

import { Metadata, Version } from "@/ProtobufDefinitions"
import { MinReaderVersion, PcoreVersion } from "@generated/pcoreVersion"

/**
 * Provides utilities to compress or sanitize metadata for transmission or storage.
 */
export class MetadataCompressor {
  /**
   * Compresses a `Metadata` object by setting its versions, whatever the input contained there:
   * `pcoreVersion` becomes the version of the Pcore specification that this library implements and
   * `minReaderVersion` the minimum reader version of that version.
   * The metadata is not validated here but by `Inspector.validateDecompressed`.
   *
   * If no metadata is provided, a `Metadata` instance with only the two versions is returned.
   *
   * @param metadata - The optional `Metadata` object to compress.
   * @returns A new `Metadata` object with the versions of this library.
   */
  static compress(metadata?: Metadata): Metadata {
    const metadataPb = metadata === undefined ? Metadata.create() : structuredClone(metadata)
    metadataPb.pcoreVersion = Version.create(PcoreVersion)
    metadataPb.minReaderVersion = Version.create(MinReaderVersion)
    return metadataPb
  }
}
