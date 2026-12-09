## typescript: 1.3.3 published vs 1.3.4 checkout

The numbers compare two versions of one SDK on one machine. They are not what a vendor sees in production: the collector is local and the client is in the same process. The exception is a measure's 'limits': over 'repeats' runs of that measure alone, each named metric's median must be under its limit. scripts/check_bench_limit.py runs and checks them. A measure's 'noise_floor' gives, per metric and SDK, the change between runs of one version that is still noise. Median (lowest–highest) of 5, 5 runs.

CPU: 1.3.3 published: AMD EPYC 9V74 80-Core Processor (5); 1.3.4 checkout: AMD EPYC 9V74 80-Core Processor (5)

| measure | metric | 1.3.3 published | 1.3.4 checkout | change |
|---|---|---|---|---|
| overhead | plain_p50_ms | 0.0671 (0.0654–0.0683) | 0.0669 (0.0662–0.0679) | -0% (noise) |
| overhead | plain_p99_ms | 0.203 (0.202–0.222) | 0.213 (0.19–0.23) | +5% (noise) |
| overhead | baton_p50_ms | 0.169 (0.169–0.173) | 0.173 (0.172–0.174) | +2% (noise) |
| overhead | baton_p99_ms | 1.52 (1.49–1.74) | 1.56 (1.44–1.62) | +3% (noise) |
| overhead | added_p50_ms | 0.102 (0.102–0.107) | 0.106 (0.106–0.107) | +4% (noise) |
| overhead | added_p99_ms | 1.32 (1.26–1.53) | 1.36 (1.23–1.4) | +3% (noise) |
| burst | plain_wall_ms | 463 (446–465) | 468 (440–493) | +1% |
| burst | plain_call_p50_ms | 0.359 (0.355–0.362) | 0.364 (0.358–0.373) | +1% |
| burst | plain_call_p99_ms | 1.87 (1.86–2.1) | 2.09 (1.75–2.14) | +11% (noise) |
| burst | wall_ms | 1,364 (1,355–1,425) | 1,488 (1,408–1,508) | +9% |
| burst | call_p50_ms | 1.26 (1.22–1.28) | 1.21 (1.16–1.25) | -3% |
| burst | call_p99_ms | 3.66 (3.27–3.82) | 3.74 (3.27–3.9) | +2% (noise) |
| burst | added_call_p50_ms | 0.901 (0.86–0.922) | 0.84 (0.806–0.882) | -7% |
| burst | added_call_p99_ms | 1.62 (1.41–1.81) | 1.73 (1.47–1.75) | +7% (noise) |
| burst | close_ms | 1.93 (1.75–2.12) | 2.15 (1.99–2.26) | +12% |
| burst | emitted | 20,400 (20,400–20,400) | 20,400 (20,400–20,400) | same |
| burst | delivered | 20,400 (20,400–20,400) | 20,400 (20,400–20,400) | same |
| burst | lost | 0 (0–0) | 0 (0–0) | same |
| outage_hang | plain_wall_ms | 455 (454–476) | 456 (448–474) | +0% (noise) |
| outage_hang | plain_call_p50_ms | 0.367 (0.363–0.374) | 0.368 (0.365–0.373) | +0% (noise) |
| outage_hang | plain_call_p99_ms | 1.78 (1.62–1.87) | 1.77 (1.54–1.9) | -0% (noise) |
| outage_hang | wall_ms | 1,033 (1,025–1,047) | 1,104 (1,078–1,125) | +7% |
| outage_hang | call_p50_ms | 0.856 (0.848–0.865) | 0.942 (0.924–0.944) | +10% |
| outage_hang | call_p99_ms | 2.68 (2.42–2.86) | 2.66 (2.48–2.76) | -1% (noise) |
| outage_hang | added_call_p50_ms | 0.489 (0.483–0.497) | 0.569 (0.558–0.577) | +16% |
| outage_hang | added_call_p99_ms | 0.982 (0.64–1.08) | 0.886 (0.868–0.939) | -10% (noise) |
| outage_hang | close_ms | 3,001 (3,001–3,002) | 3,001 (3,000–3,001) | +0% (noise) |
| outage_hang | emitted | 20,400 (20,400–20,400) | 20,400 (20,400–20,400) | same |
| outage_hang | delivered | 0 (0–0) | 0 (0–0) | same |
| outage_hang | lost | 20,400 (20,400–20,400) | 20,400 (20,400–20,400) | same |
| outage_down | plain_wall_ms | 473 (463–478) | 475 (460–478) | +1% (noise) |
| outage_down | plain_call_p50_ms | 0.363 (0.359–0.368) | 0.365 (0.363–0.372) | +1% (noise) |
| outage_down | plain_call_p99_ms | 1.87 (1.71–1.87) | 1.8 (1.69–1.91) | -3% (noise) |
| outage_down | wall_ms | 1,056 (1,043–1,085) | 1,114 (1,106–1,156) | +5% |
| outage_down | call_p50_ms | 0.872 (0.862–0.888) | 0.948 (0.936–0.969) | +9% |
| outage_down | call_p99_ms | 2.77 (2.6–2.87) | 2.56 (2.4–2.86) | -8% |
| outage_down | added_call_p50_ms | 0.509 (0.503–0.521) | 0.583 (0.57–0.606) | +15% |
| outage_down | added_call_p99_ms | 0.934 (0.724–1.08) | 0.756 (0.628–0.944) | -19% (noise) |
| outage_down | close_ms | 1,030 (998–1,036) | 965 (927–979) | -6% |
| outage_down | emitted | 20,400 (20,400–20,400) | 20,400 (20,400–20,400) | same |
| outage_down | delivered | 0 (0–0) | 0 (0–0) | same |
| outage_down | lost | 20,400 (20,400–20,400) | 20,400 (20,400–20,400) | same |
| memory | heap_after_warmup_bytes | 25,698,448 (25,671,760–26,157,280) | 23,178,096 (23,165,488–23,188,160) | -10% |
| memory | heap_at_half_bytes | 26,131,560 (26,121,296–26,142,328) | 23,218,968 (23,188,064–23,252,808) | -11% |
| memory | heap_at_end_bytes | 26,228,736 (26,225,512–26,241,440) | 23,324,488 (23,278,320–23,330,656) | -11% |
| memory | growth_per_call_bytes | 10.1 (8.7–11) | 10.1 (7.4–11.4) | -0.0888 (noise) |
| memory_outage | heap_after_warmup_bytes | 26,430,336 (26,424,080–26,522,096) | 23,517,872 (23,447,280–23,577,032) | -11% |
| memory_outage | heap_at_half_bytes | 27,653,936 (27,647,968–27,678,576) | 24,708,288 (24,673,080–24,717,784) | -11% |
| memory_outage | heap_at_end_bytes | 27,604,896 (27,562,896–27,610,416) | 24,654,120 (24,642,272–24,678,824) | -11% |
| memory_outage | growth_per_call_bytes | -5.08 (-8.63–-4.35) | -4.62 (-6.6–-1.9) | +0.464 (noise) |
| large_result | plain_p50_ms | 0.0469 (0.0456–0.0485) | 0.0459 (0.0454–0.0473) | -2% (noise) |
| large_result | plain_p99_ms | 0.134 (0.132–0.142) | 0.132 (0.125–0.142) | -1% (noise) |
| large_result | baton_p50_ms | 0.553 (0.549–0.556) | 0.556 (0.552–0.563) | +0% (noise) |
| large_result | baton_p99_ms | 3.14 (3.09–3.6) | 3.23 (3.15–3.38) | +3% (noise) |
| large_result | added_p50_ms | 0.506 (0.503–0.509) | 0.51 (0.505–0.518) | +1% |
| large_result | added_p99_ms | 3.01 (2.95–3.46) | 3.1 (3.03–3.24) | +3% (noise) |
| large_result | heap_growth_bytes | 733,648 (726,104–759,120) | 699,672 (659,608–737,784) | -5% |
| large_result | emitted | 2,200 (2,200–2,200) | 2,200 (2,200–2,200) | same |
| large_result | delivered | 2,200 (2,200–2,200) | 2,200 (2,200–2,200) | same |
| large_result | lost | 0 (0–0) | 0 (0–0) | same |
| process | max_rss_bytes | 219,291,648 (217,399,296–224,763,904) | 203,460,608 (202,219,520–208,842,752) | -7% |
