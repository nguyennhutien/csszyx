# The step runner of scripts/verify-like-ci.sh: the timing table, the decision
# whether this machine runs side steps beside the others, and the side steps
# themselves. Sourced, never run; it expects `set -euo pipefail` from its
# caller. scripts/verify-steps.test.mjs sources it the same way.
#
# shellcheck shell=bash

# Every step is timed, and a table of all of them is printed when the script
# exits, failed runs included. Without the numbers there was nothing to tell
# which step a slow run spent its time in, or whether a change made it faster.
# SECONDS rather than a sub-second clock: the stock macOS bash is 3.2.
STEP_NAMES=()
STEP_SECS=()
STEP_LABEL=""
STEP_START=0
CLOSING=""

step_close() {
    [ -n "$STEP_LABEL" ] || return 0
    local secs=$((SECONDS - STEP_START))
    STEP_NAMES+=("${STEP_LABEL%% (*}")
    STEP_SECS+=("$secs")
    echo "[verify-like-ci] ${secs}s: ${STEP_LABEL%% (*}"
    STEP_LABEL=""
}

step() {
    step_close
    reap_side
    STEP_LABEL="$1"
    STEP_START=$SECONDS
    echo "[verify-like-ci] $1..."
}

step_summary() {
    local status=$? failed="" failed_at i
    [ "$status" -ne 0 ] && failed="${STEP_LABEL%% (*}"
    step_close
    # The row of the step that was running, taken before the side steps that
    # are collected below add theirs.
    failed_at=$((${#STEP_NAMES[@]} - 1))
    stop_side_steps
    [ "${#STEP_NAMES[@]}" -gt 0 ] || return 0
    echo
    echo "[verify-like-ci] Step timings (seconds):"
    for i in "${!STEP_NAMES[@]}"; do
        if [ -n "$failed" ] && [ "$i" -eq "$failed_at" ]; then
            printf '  %6s  %s  <- FAILED\n' "${STEP_SECS[$i]}" "${STEP_NAMES[$i]}"
        else
            printf '  %6s  %s\n' "${STEP_SECS[$i]}" "${STEP_NAMES[$i]}"
        fi
    done
    printf '  %6s  total\n' "$SECONDS"
    # After the table, so the last line of a green run is the one that says
    # what it did not run.
    if [ "$status" -eq 0 ] && [ -n "$CLOSING" ]; then
        echo
        echo "$CLOSING"
    fi
    [ -z "$SIDE_FAILED" ] || echo "[verify-like-ci] FAILED beside the other steps: $SIDE_FAILED"
}

# Whether this machine runs the side steps beside the others. Decided from what
# the machine has, never from its name, and every doubt answers no: a number
# that cannot be read counts as zero. No environment variable turns it on;
# `VERIFY_PARALLEL=0` turns it off.
PARALLEL_MIN_CPUS=12
PARALLEL_MIN_MEM_GB=24
PARALLEL_MIN_FREE_GB=12
PARALLEL=0
PARALLEL_WHY=""

# Prints the first word of a file when it is a whole number bash can count
# with, nothing otherwise. A number of 19 digits or more is a limit that says
# "none" (cgroup v1 writes one), and arithmetic on it would wrap.
whole_number_in() {
    local value=""
    [ -r "$1" ] && read -r value _ <"$1" || true
    case "$value" in
        '' | *[!0-9]* | ???????????????????*) ;;
        *) echo "$value" ;;
    esac
}

# decide_parallel [<meminfo file> [<cgroup directory> [<processors> [<cgroup membership file>]]]]
# The arguments are for the tests; the mirror calls it with none.
decide_parallel() {
    local meminfo="${1:-/proc/meminfo}" cgroup="${2:-/sys/fs/cgroup}" cpus="${3:-}"
    local membership="${4:-/proc/self/cgroup}"
    local total_kb free_kb limit="" room="" found used quota period dir depth
    PARALLEL=0
    if [ "${VERIFY_PARALLEL:-}" = 0 ]; then
        PARALLEL_WHY="VERIFY_PARALLEL=0"
        return 0
    fi
    if [ "$(uname -s)" != Linux ] || [ ! -r "$meminfo" ]; then
        PARALLEL_WHY="not a Linux machine"
        return 0
    fi
    [ -n "$cpus" ] || cpus="$(nproc 2>/dev/null || echo 0)"
    total_kb="$(awk '/^MemTotal:/ { print $2 }' "$meminfo" 2>/dev/null || true)"
    free_kb="$(awk '/^MemAvailable:/ { print $2 }' "$meminfo" 2>/dev/null || true)"
    case "$cpus" in '' | *[!0-9]*) cpus=0 ;; esac
    case "$total_kb" in '' | *[!0-9]*) total_kb=0 ;; esac
    case "$free_kb" in '' | *[!0-9]*) free_kb=0 ;; esac

    # A container or a systemd slice can be given less than the machine has,
    # and `nproc` and /proc/meminfo still show the machine. A limit holds for
    # the cgroup this shell is in and for every cgroup above it, so each one up
    # to the root is read (cgroup v2). The smallest limit counts as the
    # memory, and the least room under any one limit as what is free: a scope
    # with room can sit in a slice the other scopes have filled.
    dir="$(awk -F: '$1 == "0" { print $3; exit }' "$membership" 2>/dev/null || true)"
    case "$dir" in *..*) dir="" ;; esac
    dir="$cgroup${dir%/}"
    [ -d "$dir" ] || dir="$cgroup"
    depth=0
    while [ "$depth" -lt 32 ]; do
        found="$(whole_number_in "$dir/memory.max")"
        if [ -n "$found" ]; then
            [ -n "$limit" ] && [ "$limit" -le "$found" ] || limit="$found"
            # A use that cannot be read counts as all of it.
            used="$(whole_number_in "$dir/memory.current")"
            used="${used:-$found}"
            [ "$used" -le "$found" ] || used="$found"
            [ -n "$room" ] && [ "$room" -le $((found - used)) ] || room=$((found - used))
        fi
        quota="" period=""
        [ ! -r "$dir/cpu.max" ] || read -r quota period <"$dir/cpu.max" || true
        case "$quota" in '' | *[!0-9]* | ???????????????????*) quota="" ;; esac
        case "$period" in '' | *[!0-9]* | 0 | ???????????????????*) period="" ;; esac
        if [ -n "$quota" ] && [ -n "$period" ] && [ $((quota / period)) -lt "$cpus" ]; then
            cpus=$((quota / period))
        fi
        [ "$dir" != "$cgroup" ] || break
        dir="${dir%/*}"
        depth=$((depth + 1))
    done
    # cgroup v1 keeps each kind of limit in a directory of its own.
    # Read at the root of each kind only: a container shows its own limit there,
    # which is the case that occurs. A v1 host that limits a slice without a
    # cgroup namespace is not walked as v2 is above.
    if [ -z "$limit" ]; then
        limit="$(whole_number_in "$cgroup/memory/memory.limit_in_bytes")"
        used="$(whole_number_in "$cgroup/memory/memory.usage_in_bytes")"
        used="${used:-$limit}"
        [ -z "$limit" ] || [ "$used" -le "$limit" ] || used="$limit"
        [ -z "$limit" ] || room=$((limit - used))
    fi
    quota="$(whole_number_in "$cgroup/cpu/cpu.cfs_quota_us")"
    period="$(whole_number_in "$cgroup/cpu/cpu.cfs_period_us")"
    if [ -n "$quota" ] && [ -n "$period" ] && [ "$period" -gt 0 ] && [ $((quota / period)) -lt "$cpus" ]; then
        cpus=$((quota / period))
    fi
    [ -z "$limit" ] || [ $((limit / 1024)) -ge "$total_kb" ] || total_kb=$((limit / 1024))
    [ -z "$room" ] || [ $((room / 1024)) -ge "$free_kb" ] || free_kb=$((room / 1024))

    PARALLEL_WHY="$cpus processors, $((total_kb / 1048576)) GB memory, $((free_kb / 1048576)) GB free"
    [ "$cpus" -ge "$PARALLEL_MIN_CPUS" ] || return 0
    [ "$total_kb" -ge $((PARALLEL_MIN_MEM_GB * 1048576)) ] || return 0
    [ "$free_kb" -ge $((PARALLEL_MIN_FREE_GB * 1048576)) ] || return 0
    PARALLEL=1
}

# A side step is one no later step reads the output of before `join_side`.
# In line it is an ordinary step. Beside the others it runs in the background
# with its output in a file, and `join_side` waits for it, prints that output
# and stops the run when it failed.
SIDE_DIR=""
SIDE_PIDS=()
SIDE_NAMES=()
SIDE_DONE=()
SIDE_FAILED=""

side_step() {
    local label="$1" index log
    shift
    if [ "$PARALLEL" -eq 0 ]; then
        step "$label"
        "$@"
        return
    fi
    index="${#SIDE_PIDS[@]}"
    log="$SIDE_DIR/$index.log"
    (
        started=$SECONDS
        trap 'echo $((SECONDS - started)) >"$log.secs"' EXIT
        "$@"
    ) >"$log" 2>&1 &
    SIDE_PIDS+=("$!")
    SIDE_DONE+=(0)
    SIDE_NAMES+=("${label%% (*}")
    echo "[verify-like-ci] Started beside the other steps: ${label%% (*}"
}

# Waits for one side step and prints its output. Sets SIDE_FAILED when it failed.
collect_side() {
    local i="$1" secs
    if wait "${SIDE_PIDS[$i]}"; then
        echo "[verify-like-ci] Output of the side step: ${SIDE_NAMES[$i]}"
    else
        SIDE_FAILED="${SIDE_FAILED:+$SIDE_FAILED, }${SIDE_NAMES[$i]}"
        echo "[verify-like-ci] FAILED, output of the side step: ${SIDE_NAMES[$i]}"
    fi
    SIDE_DONE[i]=1
    cat "$SIDE_DIR/$i.log"
    secs="$(cat "$SIDE_DIR/$i.log.secs" 2>/dev/null || echo '?')"
    STEP_NAMES+=("${SIDE_NAMES[$i]} (beside the other steps)")
    STEP_SECS+=("$secs")
}

# Waits for side steps, prints their output and stops the run when one failed.
# With a label it collects that one step, with none every step started so far.
join_side() {
    local only="${1:-}" i
    only="${only%% (*}"
    for ((i = 0; i < ${#SIDE_PIDS[@]}; i++)); do
        [ "${SIDE_DONE[$i]}" -eq 0 ] || continue
        [ -z "$only" ] || [ "$only" = "${SIDE_NAMES[$i]}" ] || continue
        step_close
        collect_side "$i"
    done
    if [ -n "$SIDE_FAILED" ]; then
        echo "[verify-like-ci] Side step(s) failed: $SIDE_FAILED" >&2
        exit 1
    fi
}

# Collects the side steps that have ended, so a failed one stops the run at
# the next step and not at the end. Called by `step`.
reap_side() {
    local i
    for ((i = 0; i < ${#SIDE_PIDS[@]}; i++)); do
        [ "${SIDE_DONE[$i]}" -eq 0 ] || continue
        kill -0 "${SIDE_PIDS[$i]}" 2>/dev/null || join_side "${SIDE_NAMES[$i]}"
    done
}

# A run that stops early has side steps nobody collected. One that already
# ended is collected here, so a failure it had is printed and named with the
# failure that stopped the run. One still running is ended, with what it
# started. Only reached beside the others, so on Linux.
kill_tree() {
    local child
    for child in $(pgrep -P "$1" 2>/dev/null); do kill_tree "$child"; done
    kill "$1" 2>/dev/null || true
}
stop_side_steps() {
    local i
    for ((i = 0; i < ${#SIDE_PIDS[@]}; i++)); do
        [ "${SIDE_DONE[$i]}" -eq 0 ] || continue
        if kill -0 "${SIDE_PIDS[$i]}" 2>/dev/null; then
            kill_tree "${SIDE_PIDS[$i]}"
            SIDE_DONE[i]=1
        else
            collect_side "$i"
        fi
    done
    [ -z "$SIDE_DIR" ] || rm -rf "$SIDE_DIR"
}
