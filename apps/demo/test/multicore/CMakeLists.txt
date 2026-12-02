# pico_multicore 검사 펌웨어. 빌드 절차는 docs/agents/testing.md의 "멀티코어 통합 테스트"에 있다.
cmake_minimum_required(VERSION 3.13)

include($ENV{PICO_SDK_PATH}/external/pico_sdk_import.cmake)

project(multicore_check C CXX ASM)
set(CMAKE_C_STANDARD 11)
pico_sdk_init()

add_executable(multicore_check multicore_check.c)
target_link_libraries(multicore_check pico_stdlib pico_multicore hardware_timer)

# 결과는 UART0(GP0, 115200)으로만 낸다
pico_enable_stdio_uart(multicore_check 1)
pico_enable_stdio_usb(multicore_check 0)

pico_add_extra_outputs(multicore_check)
