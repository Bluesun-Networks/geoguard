// Fixed Bash shared by every generated script: argument handling, lockout check,
// confirmation, rollback and removal. String.raw keeps backslashes and \${ intact.
export const runtime = String.raw`
# Set REPLY to an address as hexadecimal digits.
to_hex() {
  if [[ $1 != *:* ]]; then
    local IFS=.
    set -- $1
    printf -v REPLY '%02x%02x%02x%02x' "$@"
    return
  fi
  local left=$1 right='' group IFS=:
  if [[ $1 == *::* ]]; then left=\${1%%::*} right=\${1#*::}; fi
  local -a head=($left) tail=($right)
  while ((\${#head[@]} + \${#tail[@]} < 8)); do head+=(0); done
  REPLY=''
  for group in "\${head[@]}" "\${tail[@]}"; do printf -v group '%04x' "0x$group"; REPLY+=$group; done
}

# Succeed when address $1 is inside one of the networks on stdin.
covered() {
  local want net bits digits rest
  to_hex "$1"; want=$REPLY
  while IFS=/ read -r net bits; do
    to_hex "$net"
    digits=$((bits / 4)) rest=$((bits % 4))
    [[ \${REPLY:0:digits} == "\${want:0:digits}" ]] || continue
    ((rest == 0 || (0x\${REPLY:digits:1} ^ 0x\${want:digits:1}) >> (4 - rest) == 0)) && return 0
  done
  return 1
}

# sudo drops SSH_CONNECTION, so look for it in the parent processes too.
ssh_session() {
  local pid=$$ found=\${SSH_CONNECTION-}
  while [[ -z $found && -n $pid ]] && ((pid > 1)); do
    found=$(tr '\0' '\n' 2>/dev/null <"/proc/$pid/environ" | sed -n 's/^SSH_CONNECTION=//p') 2>/dev/null || true
    pid=$(sed -n 's/^PPid:[[:space:]]*//p' "/proc/$pid/status" 2>/dev/null) || true
  done
  echo "$found"
}

# Succeed when the policy would refuse new connections from the current SSH client.
locked_out() {
  local port range family=4 hit=1
  read -r client _ _ port <<<"$(ssh_session)"
  [[ -n $client ]] || return 1
  client=\${client%%%*}
  [[ $client == ::ffff:*.* ]] && client=\${client#::ffff:}
  [[ $client == *:* ]] && family=6
  [[ " $families " == *" $family "* ]] || return 1
  if [[ -n $tcp_ports$udp_ports ]]; then
    for range in $tcp_ports; do ((port >= \${range%-*} && port <= \${range#*-})) && hit=0; done
    ((hit == 0)) || return 1
  fi
  covered "$client" < <(management$family) && return 1
  if [[ $action == BLOCK ]]; then covered "$client" < <(sources$family)
  else ! covered "$client" < <(sources$family); fi
}

tools() { local t; for t in iptables ip6tables; do if command -v "$t" >/dev/null; then echo "$t"; fi; done; }

# Restore one iptables family to the rules saved in file $2, or remove GeoGuard from it.
restore_chains() {
  local tool=$1 saved=\${2-} jump=''
  if $tool -C INPUT -j GEOGUARD 2>/dev/null; then jump='-D INPUT -j GEOGUARD'; fi
  if [[ -z $saved || ! -f $saved ]]; then
    $tool -S GEOGUARD >/dev/null 2>&1 || return 0
    saved=''
  fi
  {
    printf '%s\n' '*filter' ':GEOGUARD - [0:0]' ':GEOGUARD_SRC - [0:0]' '-F GEOGUARD' '-F GEOGUARD_SRC' "$jump"
    if [[ -n $saved ]]; then
      sed -n '/^-A/p' "$saved"
      if [[ -f $saved.jump ]]; then echo '-I INPUT 1 -j GEOGUARD'; fi
    else printf '%s\n' '-X GEOGUARD' '-X GEOGUARD_SRC'; fi
    echo COMMIT
  } | $tool-restore -w --noflush
}

# The kernel refuses to destroy a set that a rule still uses, so this keeps the active one.
clean_sets() {
  local name
  command -v ipset >/dev/null || return 0
  for name in gg4_a gg4_b gg6_a gg6_b; do ipset destroy "$name" 2>/dev/null || true; done
}

save_state() {
  local tool
  if [[ $engine == nftables ]]; then
    nft list table inet geoguard >"$state/nft" 2>/dev/null || rm -f "$state/nft"
    return
  fi
  for tool in $(tools); do
    $tool -S GEOGUARD >"$state/$tool" 2>/dev/null || { rm -f "$state/$tool"; continue; }
    $tool -S GEOGUARD_SRC >>"$state/$tool" 2>/dev/null || true
    if $tool -C INPUT -j GEOGUARD 2>/dev/null; then : >"$state/$tool.jump"; fi
  done
}

restore_state() {
  local tool status=0
  if [[ $engine == nftables ]]; then
    { printf '%s\n' 'add table inet geoguard' 'delete table inet geoguard'
      if [[ -f $state/nft ]]; then cat "$state/nft"; fi; } | nft -f -
    return
  fi
  for tool in $(tools); do restore_chains "$tool" "$state/$tool" || status=1; done
  clean_sets
  return $status
}

# Exactly one process may settle a pending change: whoever creates this directory.
claim() { mkdir "$state/settled" 2>/dev/null; }

undo() {
  trap - EXIT
  trap '' HUP INT TERM
  set +e
  if claim; then
    if restore_state; then
      echo 'GeoGuard policy not applied. Previous rules restored.' >&2
      rm -rf "$state"
    else echo "Rollback failed. Saved rules are in $state" >&2; fi
  fi
  exit 1
}

# Roll back if the main process dies, or hangs well past its own deadline.
watchdog() {
  trap - EXIT
  trap '' HUP INT TERM
  set +e
  local left=$((seconds + 60))
  while [[ -d $state && ! -d $state/settled ]]; do
    if ! kill -0 $$ 2>/dev/null || ((left-- <= 0)); then undo; fi
    sleep 1 9>&-
  done
}

remove_policy() {
  local tool
  for tool in $(tools); do restore_chains "$tool"; done
  if command -v nft >/dev/null; then nft 'add table inet geoguard; delete table inet geoguard'; fi
  clean_sets
  echo 'GeoGuard rules removed'
}

main() {
  local mode=ask force=0 arg cmd answer=''
  for arg in "$@"; do
    case $arg in
      --yes) mode=yes ;;
      --remove) mode=remove ;;
      --allow-lockout) force=1 ;;
      *) echo 'Usage: bash policy.sh [--yes] [--allow-lockout] | --remove' >&2; exit 2 ;;
    esac
  done
  seconds=\${GEOGUARD_CONFIRM_SECONDS:-60}
  [[ $seconds =~ ^[1-9][0-9]{0,3}$ ]] || { echo 'GEOGUARD_CONFIRM_SECONDS must be 1 to 9999' >&2; exit 2; }
  ((EUID == 0)) || { echo 'Run as root' >&2; exit 1; }
  if [[ $mode == remove ]]; then commands='flock sed'; fi
  for cmd in $commands; do
    command -v "$cmd" >/dev/null || { echo "Missing $cmd" >&2; exit 1; }
  done
  exec 9>/run/geoguard.lock
  flock -w 10 9 || { echo 'Another GeoGuard change is running or awaiting confirmation' >&2; exit 1; }
  if [[ $mode == remove ]]; then remove_policy; return; fi

  if [[ $mode == ask ]] && ! { : </dev/tty; } 2>/dev/null; then
    echo 'No terminal to confirm on. Nothing changed. Use --yes to apply without confirmation.' >&2
    exit 1
  fi
  if ((force == 0)) && locked_out; then
    echo "This policy would block new SSH connections from $client. Nothing changed." >&2
    echo 'Add that address to the management list, or use --allow-lockout.' >&2
    exit 1
  fi

  state=$(mktemp -d /run/geoguard.XXXXXXXX)
  save_state
  trap undo EXIT
  trap 'exit 1' HUP INT TERM
  watchdog </dev/null >/dev/null 2>&1 &
  apply_policy
  if [[ $mode == ask ]]; then
    echo 'Policy active. Open a NEW connection to this host now: existing sessions prove nothing.' >/dev/tty
    read -r -t "$seconds" -p "Type keep within $seconds seconds, or the previous rules return: " answer </dev/tty 2>/dev/tty || true
    [[ $answer == keep ]] || exit 1
  fi
  claim || exit 1
  trap - EXIT
  rm -rf "$state"
  if [[ $engine == iptables ]]; then clean_sets; fi
  if [[ -d /sys/class/net/docker0 ]]; then
    echo 'Note: published container ports are forwarded traffic, which this policy does not filter.'
  fi
  echo 'GeoGuard policy applied'
}

main "$@"
`.replaceAll("\\${", "${");
