#!/bin/bash

# Created by Steve Merschel 2025
#
# Copyright © 2025 PREVENTICUS GmbH
#
# Redistribution and use in source and binary forms, with or without modification,
# are permitted provided that the following conditions are met:
#
# 1. Redistributions of source code must retain the above copyright notice,
#    this list of conditions and the following disclaimer.
#
# 2. Redistributions in binary form must reproduce the above copyright notice,
#    this list of conditions and the following disclaimer in the documentation
#    and/or other materials provided with the distribution.
#
# 3. Neither the name of the copyright holder nor the names of its contributors
#    may be used to endorse or promote products derived from this software without
#    specific prior written permission.
#
# THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
# ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
# WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
# DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR
# ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
# (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
# LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
# ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
# (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
# SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

set -euo pipefail

# Generates src/generated/pcore/ from the pcore.proto of the tag named in .pcore-version and
# copies the file tests of the specification (the binary *.pcore files and decompressionFiles.json)
# to tests/spec/. Everything is created in a temporary directory and replaces the existing
# directories only after everything has succeeded, so a failure (e.g. no network) leaves the
# project untouched.

REPO_URL="https://github.com/preventicus/pcore.git"
PROTO_FILE="pcore.proto"
OUT_DIR="./src/generated/pcore"
SPEC_TESTS_DIR="./tests/spec"
VERSION_FILE=".pcore-version"

if [ ! -f "$VERSION_FILE" ]; then
    echo "❌ Error: Version file $VERSION_FILE not found." >&2
    exit 1
fi

SPECIFIED_TAG=$(cat "$VERSION_FILE")

# removed on every exit, also after an error
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/pcore-generate.XXXXXX")"
trap 'rm -rf "$WORK_DIR"' EXIT

CLONE_DIR="$WORK_DIR/pcore"
PROTO_DIR="$CLONE_DIR/protobuf_definitions"
NEW_OUT_DIR="$WORK_DIR/generated"
NEW_SPEC_TESTS_DIR="$WORK_DIR/spec"

echo ">> Cloning repository from $REPO_URL..."
git clone "$REPO_URL" "$CLONE_DIR"

echo ">> Checking out tag: $SPECIFIED_TAG"
git -C "$CLONE_DIR" -c advice.detachedHead=false checkout "tags/$SPECIFIED_TAG" || {
    echo "❌ Tag '$SPECIFIED_TAG' not found." >&2
    exit 1
}

VERSION="${SPECIFIED_TAG#v}"

echo ">> Compiling proto file with protobuf-ts..."
mkdir -p "$NEW_OUT_DIR"
PATH="./node_modules/.bin:$PATH" protoc \
  --ts_out="$NEW_OUT_DIR" \
  --ts_opt=long_type_number \
  --ts_opt=optimize_code_size \
  --proto_path="$PROTO_DIR" \
  "$PROTO_DIR/$PROTO_FILE"

IFS='.' read -r MAJOR MINOR PATCH <<< "$VERSION"
MAJOR=$((10#$MAJOR))
MINOR=$((10#$MINOR))
PATCH=$((10#$PATCH))

# The minimum reader version of the implemented version stands in the table of the section
# "Minimum reader version" of the specification, as the row "| MAJOR.MINOR | X.Y |".
# It is written with patch number 0, as the specification says.
MIN_READER_VERSION=$(awk -F'|' -v version="$MAJOR.$MINOR" '
  /^### Minimum reader version/ { in_section = 1; next }
  in_section && /^#/ { in_section = 0 }
  in_section && NF >= 3 {
    gsub(/[ \t]/, "", $2)
    gsub(/[ \t]/, "", $3)
    if ($2 == version) { print $3; exit }
  }
' "$CLONE_DIR/README.md")

if ! [[ "$MIN_READER_VERSION" =~ ^[0-9]+\.[0-9]+$ ]]; then
    echo "❌ Minimum reader version of version $MAJOR.$MINOR not found in the README of the specification." >&2
    exit 1
fi

IFS='.' read -r MIN_READER_MAJOR MIN_READER_MINOR <<< "$MIN_READER_VERSION"
MIN_READER_MAJOR=$((10#$MIN_READER_MAJOR))
MIN_READER_MINOR=$((10#$MIN_READER_MINOR))

cat <<EOF > "$NEW_OUT_DIR/pcoreVersion.ts"
// This file is auto-generated. Do not modify manually.
// The version of the Pcore specification that this library implements.
export const PcoreVersion = {
    major: ${MAJOR},
    minor: ${MINOR},
    patch: ${PATCH}
};
// The oldest version of the Pcore specification whose implementations read data of PcoreVersion.
export const MinReaderVersion = {
    major: ${MIN_READER_MAJOR},
    minor: ${MIN_READER_MINOR},
    patch: 0
};
EOF

# The file tests of the specification: the binary files are the only exchange format, so every
# implementation must read exactly these files. The paths below tests/spec/ are those below unittest/
# of the specification, as decompressionFiles.json names them.
echo ">> Copying the file tests of the specification..."
mkdir -p "$NEW_SPEC_TESTS_DIR/files" "$NEW_SPEC_TESTS_DIR/decompression"
cp "$CLONE_DIR/unittest/files/"*.pcore "$NEW_SPEC_TESTS_DIR/files/"
cp "$CLONE_DIR/unittest/decompression/decompressionFiles.json" "$NEW_SPEC_TESTS_DIR/decompression/"

echo ">> Replacing output directories..."
rm -rf "$OUT_DIR" "$SPEC_TESTS_DIR"
mkdir -p "$(dirname "$OUT_DIR")" "$(dirname "$SPEC_TESTS_DIR")"
mv "$NEW_OUT_DIR" "$OUT_DIR"
mv "$NEW_SPEC_TESTS_DIR" "$SPEC_TESTS_DIR"

echo "✅ Proto generation complete: $OUT_DIR, $SPEC_TESTS_DIR"
