# Detect OS
UNAME_BIN=$(command -v uname)

case $("${UNAME_BIN}" | tr '[:upper:]' '[:lower:]') in
linux*)
  if [[ $("${UNAME_BIN}" -r) =~ Microsoft ]]; then
    export IS_WSL=true
  else
    export IS_LINUX=true
  fi
  ;;
darwin*)
  export IS_MAC=true
  ;;
msys* | cygwin* | mingw* | nt | win*)
  export IS_WIN=true
  ;;
esac

# Determine dotfiles root
export DOTFILES_ROOT=${HOME}

# Use brew
if [[ $IS_MAC ]]; then
  eval "$(/opt/homebrew/bin/brew shellenv)"
fi

# Doogat
export DOOGAT_CFG="${DOTFILES_ROOT}/.doogat/config.yml"
export DOO_CFG="${DOTFILES_ROOT}/.doogat/doo.conf.yml"
export PATH="$PATH:${DOTFILES_ROOT}/.local/bin/doogat/pingl:${DOTFILES_ROOT}/.local/bin/doogat/doo"

# Support kubectl plugins
export PATH="${PATH}:${DOTFILES_ROOT}/.krew/bin"

# Python wheels
export PATH="${DOTFILES_ROOT}/.local/bin:${PATH}"

# mise shims
export PATH="${HOME}/.local/share/mise/shims:${PATH}"

# Rust (rustup)
export PATH="${HOME}/.cargo/bin:${PATH}"

# Personal scripts (tracked in buvis)
export PATH="${HOME}/bin:${PATH}"

# Set my editor and git editor
export EDITOR="nvim"
export GIT_EDITOR="nvim"

# Use ag for feeding into fzf for searching files.
export FZF_DEFAULT_COMMAND='fd --type f --hidden --exclude .git'

# Color: https://github.com/junegunn/fzf/wiki/Color-schemes - Solarized Dark
# Bind F1 key to toggle preview window on/off
export FZF_DEFAULT_OPTS='--bind "F1:toggle-preview" --preview "rougify {} 2> /dev/null || cat {} 2> /dev/null || tree -C {} 2> /dev/null | head -100" --color dark,hl:33,hl+:37,fg+:235,bg+:136,fg+:254 --color info:254,prompt:37,spinner:108,pointer:235,marker:235'

# Show long commands if needed
# From https://github.com/junegunn/fzf/wiki/Configuring-shell-key-bindings
# Bind F1 key to toggle preview window on/off
export FZF_CTRL_R_OPTS='--bind "F1:toggle-preview" --preview "echo {}" --preview-window down:3:hidden:wrap'

# Fix locale when sshing
export LANG=en_US.UTF-8

# Prefer GNU utils on Mac
if [[ $IS_MAC ]]; then
  BREW_BIN="/usr/local/bin/brew"
  if [ -f "/opt/homebrew/bin/brew" ]; then
    BREW_BIN="/opt/homebrew/bin/brew"
  fi

  if type "${BREW_BIN}" &>/dev/null; then
    BREW_PREFIX="$("${BREW_BIN}" --prefix)"
    export BREW_PREFIX
    for bindir in "${BREW_PREFIX}/opt/"*"/libexec/gnubin"; do export PATH=$bindir:$PATH; done
    for bindir in "${BREW_PREFIX}/opt/"*"/bin"; do export PATH=$bindir:$PATH; done
    for mandir in "${BREW_PREFIX}/opt/"*"/libexec/gnuman"; do export MANPATH=$mandir:$MANPATH; done
    for mandir in "${BREW_PREFIX}/opt/"*"/share/man/man1"; do export MANPATH=$mandir:$MANPATH; done
  fi
fi

# Use gpg with ssh
if [[ $IS_MAC ]]; then
  # A shell with no terminal gets "not a tty" from tty. A tool that writes to
  # $GPG_TTY then creates a file of that name in its folder. Take the terminal
  # when there is one, keep an inherited device path, and drop anything else.
  if tty_path=$(tty 2>/dev/null); then
    export GPG_TTY=$tty_path
  elif [[ ${GPG_TTY-} != /dev/* ]]; then
    unset GPG_TTY
  fi
  unset tty_path

  # Lazy-load SSH socket only when needed
  ssh() {
    SSH_AUTH_SOCK=$(gpgconf --list-dirs agent-ssh-socket)
    export SSH_AUTH_SOCK
    gpgconf --launch gpg-agent
    LC_CTYPE="en_US.UTF-8" TERM=xterm-256color command ssh "$@"
  }

fi

# Keep churn-heavy caches out of project trees (fseventsd/Backblaze load)
export PYTHONDONTWRITEBYTECODE=1
export RUFF_CACHE_DIR="${HOME}/.cache/ruff"
export PYTEST_ADDOPTS="-o cache_dir=${HOME}/.cache/pytest"
