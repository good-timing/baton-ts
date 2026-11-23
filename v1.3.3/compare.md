## typescript: 1.3.2 published vs 1.3.3 checkout

The numbers compare two versions of one SDK on one machine. They are not what a vendor sees in production: the collector is local and the client is in the same process. The exception is a measure's 'limits': over 'repeats' runs of that measure alone, each named metric's median must be under its limit. scripts/check_bench_limit.py runs and checks them. A measure's 'noise_floor' gives, per metric and SDK, the change between runs of one version that is still noise. Median (lowest–highest) of 5, 5 runs.

CPU: 1.3.2 published: Intel(R) Xeon(R) 6975P-C (5); 1.3.3 checkout: Intel(R) Xeon(R) 6975P-C (5)

| measure | metric | 1.3.2 published | 1.3.3 checkout | change |
|---|---|---|---|---|
| overhead | plain_p50_ms | 0.045 (0.0442–0.0472) | 0.0526 (0.0449–0.0556) | +17% |
| overhead | plain_p99_ms | 0.165 (0.151–0.172) | 0.17 (0.164–0.177) | +3% (noise) |
| overhead | baton_p50_ms | 0.0987 (0.098–0.101) | 0.102 (0.101–0.107) | +4% |
| overhead | baton_p99_ms | 1.26 (1.17–1.36) | 1.25 (1.13–1.29) | -0% (noise) |
| overhead | added_p50_ms | 0.0536 (0.0529–0.0553) | 0.0512 (0.048–0.0573) | -4% |
| overhead | added_p99_ms | 1.08 (1.01–1.2) | 1.08 (0.966–1.13) | -0% (noise) |
| burst | plain_wall_ms | 368 (366–376) | 370 (368–377) | +0% (noise) |
| burst | plain_call_p50_ms | 0.306 (0.301–0.309) | 0.307 (0.306–0.31) | +0% (noise) |
| burst | plain_call_p99_ms | 1.55 (1.5–1.6) | 1.52 (1.49–1.53) | -2% (noise) |
| burst | wall_ms | 1,071 (1,048–1,084) | 1,100 (1,088–1,115) | +3% |
| burst | call_p50_ms | 0.847 (0.838–0.856) | 0.838 (0.827–0.897) | -1% |
| burst | call_p99_ms | 2.86 (2.8–3.04) | 2.75 (2.72–2.97) | -4% |
| burst | added_call_p50_ms | 0.54 (0.537–0.549) | 0.531 (0.516–0.589) | -2% |
| burst | added_call_p99_ms | 1.35 (1.25–1.46) | 1.26 (1.21–1.45) | -7% (noise) |
| burst | close_ms | 1.67 (1.6–1.7) | 2.05 (1.9–2.1) | +23% |
| burst | emitted | 20,400 (20,400–20,400) | 20,400 (20,400–20,400) | same |
| burst | delivered | 20,400 (20,400–20,400) | 20,400 (20,400–20,400) | same |
| burst | lost | 0 (0–0) | 0 (0–0) | same |
| outage_hang | plain_wall_ms | 380 (373–382) | 377 (374–381) | -1% (noise) |
| outage_hang | plain_call_p50_ms | 0.312 (0.312–0.313) | 0.314 (0.313–0.315) | +0% |
| outage_hang | plain_call_p99_ms | 1.36 (1.32–1.55) | 1.36 (1.35–1.44) | -0% (noise) |
| outage_hang | wall_ms | 749 (744–758) | 787 (776–792) | +5% |
| outage_hang | call_p50_ms | 0.619 (0.614–0.627) | 0.656 (0.653–0.66) | +6% |
| outage_hang | call_p99_ms | 2 (1.89–2.1) | 2 (1.97–2.07) | -0% (noise) |
| outage_hang | added_call_p50_ms | 0.306 (0.302–0.315) | 0.342 (0.34–0.345) | +12% |
| outage_hang | added_call_p99_ms | 0.63 (0.486–0.721) | 0.639 (0.61–0.645) | +1% (noise) |
| outage_hang | close_ms | 3,001 (3,000–3,001) | 3,001 (3,001–3,002) | +0% |
| outage_hang | emitted | 20,400 (20,400–20,400) | 20,400 (20,400–20,400) | same |
| outage_hang | delivered | 0 (0–0) | 0 (0–0) | same |
| outage_hang | lost | 20,400 (20,400–20,400) | 20,400 (20,400–20,400) | same |
| outage_down | plain_wall_ms | 388 (381–398) | 387 (380–400) | -0% (noise) |
| outage_down | plain_call_p50_ms | 0.309 (0.307–0.31) | 0.311 (0.309–0.316) | +1% |
| outage_down | plain_call_p99_ms | 1.45 (1.39–1.55) | 1.48 (1.37–1.57) | +2% (noise) |
| outage_down | wall_ms | 769 (756–779) | 809 (784–811) | +5% |
| outage_down | call_p50_ms | 0.627 (0.625–0.632) | 0.665 (0.653–0.67) | +6% |
| outage_down | call_p99_ms | 2.09 (1.95–2.21) | 2.01 (1.94–2.08) | -4% (noise) |
| outage_down | added_call_p50_ms | 0.319 (0.315–0.322) | 0.355 (0.339–0.359) | +11% |
| outage_down | added_call_p99_ms | 0.622 (0.559–0.677) | 0.53 (0.451–0.62) | -15% |
| outage_down | close_ms | 1,320 (1,308–1,331) | 1,281 (1,276–1,307) | -3% |
| outage_down | emitted | 20,400 (20,400–20,400) | 20,400 (20,400–20,400) | same |
| outage_down | delivered | 0 (0–0) | 0 (0–0) | same |
| outage_down | lost | 20,400 (20,400–20,400) | 20,400 (20,400–20,400) | same |
| memory | heap_after_warmup_bytes | 26,195,064 (25,685,936–26,197,424) | 22,764,760 (22,748,800–23,221,128) | -13% |
| memory | heap_at_half_bytes | 26,136,800 (26,114,536–26,139,096) | 23,229,656 (23,206,800–23,249,664) | -11% |
| memory | heap_at_end_bytes | 26,236,880 (26,233,848–26,245,784) | 23,310,648 (23,302,472–23,335,312) | -11% |
| memory | growth_per_call_bytes | 10.7 (9.56–12.2) | 8.59 (7.73–9.79) | -2.08 (noise) |
| memory_outage | heap_after_warmup_bytes | 26,441,368 (26,437,120–26,527,168) | 23,472,720 (23,466,224–23,584,336) | -11% |
| memory_outage | heap_at_half_bytes | 27,711,808 (27,705,304–27,715,544) | 24,735,792 (24,716,704–24,740,776) | -11% |
| memory_outage | heap_at_end_bytes | 27,662,808 (27,648,448–27,667,824) | 24,682,568 (24,681,328–24,699,072) | -11% |
| memory_outage | growth_per_call_bytes | -4.87 (-6.34–-4.71) | -4.17 (-5.43–-3.41) | +0.7 (noise) |
| large_result | plain_p50_ms | 0.0366 (0.0363–0.0374) | 0.0371 (0.0359–0.0375) | +1% (noise) |
| large_result | plain_p99_ms | 0.123 (0.114–0.14) | 0.112 (0.101–0.134) | -9% |
| large_result | baton_p50_ms | 0.454 (0.449–0.457) | 0.457 (0.456–0.459) | +1% (noise) |
| large_result | baton_p99_ms | 3.25 (3.24–3.28) | 3.26 (3.14–3.32) | +0% (noise) |
| large_result | added_p50_ms | 0.416 (0.412–0.42) | 0.42 (0.418–0.422) | +1% |
| large_result | added_p99_ms | 3.13 (3.12–3.14) | 3.13 (3.02–3.21) | -0% (noise) |
| large_result | heap_growth_bytes | 698,040 (696,136–707,000) | 703,648 (656,600–709,328) | +1% (noise) |
| large_result | emitted | 2,200 (2,200–2,200) | 2,200 (2,200–2,200) | same |
| large_result | delivered | 2,200 (2,200–2,200) | 2,200 (2,200–2,200) | same |
| large_result | lost | 0 (0–0) | 0 (0–0) | same |
| process | max_rss_bytes | 219,443,200 (219,058,176–220,860,416) | 204,914,688 (202,391,552–209,960,960) | -7% |
