# Makes sure that the included Node.js works. Used by the other scripts, which run it in their own folder

if ! app/node --version > /dev/null 2>&1; then
  # Many systems do not have this library, which Node.js needs
  LD_LIBRARY_PATH="$PWD/app/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
  export LD_LIBRARY_PATH
fi

if ! reason=$(app/node --version 2>&1); then
  echo "Agnai can't run on this computer:"
  echo "$reason"
  echo
  echo "This download is for: Linux, @CPU@"
  echo "This computer is:     $(uname -s), $(uname -m), $(getconf LONG_BIT 2> /dev/null || echo unknown)-bit system"
  echo
  echo "- If these don't match, use the other Linux download. 32-bit systems are not supported."
  echo "- If it says \"Permission denied\", move the folder to your home folder, and extract it again"
  echo "  with: tar -xzf <file>. USB sticks and shared folders often can't run programs."
  exit 1
fi
