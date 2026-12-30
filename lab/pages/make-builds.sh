# make-builds.sh <folder>: four checkouts of one master that differ in one change each. node_modules and the data are shared.
set -e
base=22d493a9; here=$PWD
make() { # name, commits to lay over the base
  git worktree add -q --detach "$1" $base
  shift_name=$1; shift
  for c in "$@"; do git -C "$shift_name" -c user.name=lab -c user.email=lab@localhost cherry-pick $c > /dev/null || {
    git -C "$shift_name" checkout -q --ours -- spec; git -C "$shift_name" add spec; git -C "$shift_name" -c user.name=lab -c user.email=lab@localhost -c core.editor=true cherry-pick --continue > /dev/null; }; done
  git -C "$shift_name" log --oneline $base..HEAD | sed "s|^|$shift_name  |"
  git -C "$shift_name" diff --stat $base -- src | tail -1
}
make $1/master
make $1/rings 904a3b59
make $1/uniform 81cc2d30
make $1/skip 81cc2d30 1a962065
