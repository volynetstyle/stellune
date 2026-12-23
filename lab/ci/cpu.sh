# How many of the cores a command keeps busy: cpu.sh <name> <command...>. A line for the whole, and one for every 10 s.
name=$1; shift
(while :; do read -r _ u n s i w q t r < /proc/stat; echo "$EPOCHREALTIME $((u+n+s+q+t)) $((i+w))"; sleep 1; done) > /tmp/cpu-$name &
sampler=$!
start=$EPOCHREALTIME
"$@"; status=$?
end=$EPOCHREALTIME
kill $sampler
awk -v name="$name" -v a=$start -v b=$end 'NR==1{b0=$2;i0=$3} {if(NR>1){d=$2-pb;j=$3-pi;c=4*d/(d+j);t++;s+=c;h[int(c+0.5)]++;line=line sprintf("%.1f ",c)} pb=$2;pi=$3}
 END{printf "CPU %s: %.0f s, %.2f cores busy on average; seconds with 0..4 busy: %d %d %d %d %d\n",name,b-a,s/t,h[0],h[1],h[2],h[3],h[4]; print "CPU " name ": " line}' /tmp/cpu-$name
exit $status
