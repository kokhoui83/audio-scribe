#!/bin/sh
set -eu

artifact_dir=${ARTIFACT_DIR:-/artifacts}
mkdir -p "$artifact_dir"

ensure_artifact() {
    name=$1
    url=$2
    expected_sha256=$3
    path="$artifact_dir/$name"

    if [ -f "$path" ]; then
        actual_sha256=$(sha256sum "$path" | cut -d ' ' -f 1)
        if [ "$actual_sha256" != "$expected_sha256" ]; then
            printf >&2 "Checksum mismatch for existing artifact '%s'; remove it from the web-artifacts volume and retry.\n" "$name"
            exit 1
        fi
        printf 'Already verified: %s\n' "$name"
        return
    fi

    temporary_path="$path.part"
    if ! curl \
        --fail \
        --location \
        --silent \
        --show-error \
        --retry 3 \
        --retry-all-errors \
        --connect-timeout 20 \
        --max-time 900 \
        --output "$temporary_path" \
        "$url"; then
        rm -f "$temporary_path"
        printf >&2 "Could not download artifact '%s'. Check the network and retry.\n" "$name"
        exit 1
    fi

    actual_sha256=$(sha256sum "$temporary_path" | cut -d ' ' -f 1)
    if [ "$actual_sha256" != "$expected_sha256" ]; then
        rm -f "$temporary_path"
        mismatch=1
        for attempt in 1 2 3; do
            printf "Checksum mismatch for '%s'; retry %d/3.\n" "$name" "$attempt" >&2
            if curl --fail --location --retry 3 --retry-all-errors \
                --connect-timeout 20 --max-time 900 --output "$temporary_path" "$url"; then
                actual_sha256=$(sha256sum "$temporary_path" | cut -d ' ' -f 1)
                if [ "$actual_sha256" = "$expected_sha256" ]; then
                    mismatch=0
                    break
                fi
                rm -f "$temporary_path"
            fi
        done
        if [ "$mismatch" -eq 1 ]; then
            printf >&2 "Checksum mismatch for downloaded artifact '%s' after 3 retries.\n" "$name"
            exit 1
        fi
    fi

    mv "$temporary_path" "$path"
    printf 'Downloaded and verified: %s\n' "$name"
}

ensure_artifact \
    segmentation-3.0.onnx \
    https://huggingface.co/briox/diarization-js-community-1/resolve/7f02c43a14eff6d4dea0a4f8099f1ca48eb163b8/segmentation-3.0.onnx \
    eb94e5e2e6b336e8411318145cd4303bf285ea8b79637dfef3400553ac3647f4
ensure_artifact \
    embedding-resnet34.onnx \
    https://huggingface.co/briox/diarization-js-community-1/resolve/7f02c43a14eff6d4dea0a4f8099f1ca48eb163b8/embedding-resnet34.onnx \
    44b3f7484f7aa8fb169123626de388100ae3fa95c0cd09421fa3ae40d434e2fd
ensure_artifact \
    plda-params-vbx.json \
    https://huggingface.co/briox/diarization-js-community-1/resolve/7f02c43a14eff6d4dea0a4f8099f1ca48eb163b8/plda-params-vbx.json \
    528e539c912eb559e86616905b06c6d016d04dd72af7200917503d087699fa75
ensure_artifact \
    silero_vad.onnx \
    https://raw.githubusercontent.com/snakers4/silero-vad/446da2ad95fc90d67a3b12e12ea3f5410b9b3ec4/src/silero_vad/data/silero_vad.onnx \
    f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31
