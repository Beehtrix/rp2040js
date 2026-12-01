---
'@cp949/rp2040js': patch
---

GPIO pad 레지스터(`PADS_BANK0` GPIO0~29)의 리셋값을 데이터시트 표 346의 `0x56`으로 바꾼다. 이전 값은 `0x36`이라 IE(입력 활성화)가 0이었다. 그래서 펌웨어가 pad를 설정하기 전에는 GPIO 입력이 `SIO GPIO_IN`과 주변장치에 보이지 않았다. DRIVE 리셋값도 12 mA에서 4 mA로 바뀐다.
