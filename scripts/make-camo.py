"""미미파 배경용 디지털(픽셀) 위장무늬 타일 생성기.

특정 군의 실제 위장무늬를 복제하지 않고, 주기적인 사인파 합으로 만든 잡음 값을
4단계로 나눠 픽셀 칸을 칠한다. 사인파 주기가 타일 크기의 약수라서 이어 붙여도 이음새가 없다.
결과물(assets/camo-digital.svg)은 이 저장소에서 직접 만든 것으로, 출처 표기나 별도 허락이 필요 없다.
실행: python3 scripts/make-camo.py [seed]
"""
import math, random, sys

seed = int(sys.argv[1]) if len(sys.argv) > 1 else 21
rng = random.Random(seed)
N, CELL = 48, 6                     # 48x48칸, 칸당 6px → 288px 타일
COLORS = ['#e9edf3', '#dde3ec', '#d0d8e4', '#c3ccda']  # UI 톤에 맞춘 회청색 4단계(밝음→어두움)
# 방향이 고르게 섞이도록 음수 주파수도 쓰고, 큰 얼룩(저주파)과 작은 조각(고주파)을 함께 더한다.
freqs = [k for k in range(-6, 7) if k]
waves = []
for _ in range(26):
    kx, ky = rng.choice(freqs + [0]), rng.choice(freqs)
    amp = 1 / math.hypot(kx, ky) ** 0.9          # 고주파일수록 약하게
    waves.append((kx, ky, rng.uniform(0, 2 * math.pi), amp * rng.uniform(.6, 1)))

def value(x, y):
    # 주기 N의 사인파 합 → 타일 경계에서 값이 이어진다.
    return sum(a * math.sin(2 * math.pi * (kx * x + ky * y) / N + p) for kx, ky, p, a in waves)

vals = [[value(x, y) + rng.uniform(-.35, .35) for x in range(N)] for y in range(N)]
flat = sorted(v for row in vals for v in row)
cuts = [flat[int(len(flat) * q)] for q in (.38, .66, .86)]  # 밝은 바탕이 넓게, 어두운 칸은 드물게
level = lambda v: sum(v > c for c in cuts)

rects = []
for y in range(N):
    x = 0
    while x < N:
        l = level(vals[y][x]); start = x
        while x < N and level(vals[y][x]) == l: x += 1
        if l: rects.append(f'<rect x="{start*CELL}" y="{y*CELL}" width="{(x-start)*CELL}" height="{CELL}" fill="{COLORS[l]}"/>')
size = N * CELL
svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 0 {size} {size}" shape-rendering="crispEdges">'
       f'<rect width="{size}" height="{size}" fill="{COLORS[0]}"/>' + ''.join(rects) + '</svg>\n')
open('assets/camo-digital.svg', 'w').write(svg)
print(f'assets/camo-digital.svg · {len(rects)} rects · {len(svg)} bytes')
