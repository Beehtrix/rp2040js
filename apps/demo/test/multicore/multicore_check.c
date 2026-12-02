// rp2040js 멀티코어 검사 펌웨어. 항목마다 UART0에 "MC PASS <이름>" 또는 "MC FAIL <이름> <설명>"을 쓰고
// 마지막에 "MC DONE <통과>/<전체>"를 쓴다. 판정은 apps/demo/test/multicore-test.ts가 한다.
// 계약: docs/design/06-multicore.md "검증".
#include <stdio.h>

#include "hardware/sync.h"
#include "hardware/timer.h"
#include "pico/multicore.h"
#include "pico/stdlib.h"

#define TOTAL 8
#define TIMEOUT_US 200000
#define FIFO_ROUNDS 20
#define SPIN_COUNT 100000
#define DIV_COUNT 1000
#define RELAUNCH_MAGIC 0xc0de0002u
#define IRQ_MAGIC 0x5a5a1234u

static int passed;

// core0과 core1이 주고받는 상태. 단계 순서는 core0이 정한다.
static volatile uint32_t core1_irq_ready;
static volatile uint32_t core1_irq_value;
static volatile uint32_t core1_lockout_ready;
static volatile uint32_t core1_ticks;
static volatile uint32_t core1_stop_ticks;
static volatile uint32_t spin_go;
static volatile uint32_t spin_counter;
static volatile uint32_t core1_spin_done;
static spin_lock_t *volatile spin_lock;
static volatile uint32_t div_go;
static volatile uint32_t core1_div_errors;
static volatile uint32_t core1_div_done;
static volatile int32_t alarm_core = -1;

static void pass(const char *name) {
  passed++;
  printf("MC PASS %s\n", name);
}

static void fail(const char *name, const char *detail) { printf("MC FAIL %s %s\n", name, detail); }

// 조건이 참이 될 때까지 기다린다. 시간 안에 안 되면 false다.
static bool wait_flag(volatile uint32_t *flag) {
  absolute_time_t deadline = make_timeout_time_us(TIMEOUT_US);
  while (!*flag) {
    if (time_reached(deadline)) {
      return false;
    }
  }
  return true;
}

// 몫·나머지가 a = q * b + r, r < b를 만족하지 않는 횟수. 두 코어가 같은 때 실행한다.
static uint32_t divide_errors(uint32_t seed) {
  uint32_t errors = 0;
  uint32_t state = seed;
  for (int i = 0; i < DIV_COUNT; i++) {
    state = state * 1664525u + 1013904223u;
    volatile uint32_t a = state;
    volatile uint32_t b = (state >> 7) % 1000u + 1u;
    uint32_t q = a / b;
    uint32_t r = a % b;
    if (q * b + r != a || r >= b) {
      errors++;
    }
    volatile int32_t sa = (int32_t)state;
    volatile int32_t sb = -(int32_t)((state >> 9) % 777u + 1u);
    int32_t sq = sa / sb;
    int32_t sr = sa % sb;
    if (sq * sb + sr != sa) {
      errors++;
    }
  }
  return errors;
}

static void core1_fifo_irq(void) {
  while (multicore_fifo_rvalid()) {
    core1_irq_value = multicore_fifo_pop_blocking();
  }
  multicore_fifo_clear_irq();
}

static void core1_main(void) {
  // launch: core1에서 본 코어 번호
  multicore_fifo_push_blocking(get_core_num());
  // fifo: 받은 값을 뒤집어 돌려준다
  for (int i = 0; i < FIFO_ROUNDS; i++) {
    uint32_t value = multicore_fifo_pop_blocking();
    multicore_fifo_push_blocking(~value);
  }
  // fifo_irq: core1 NVIC의 SIO_IRQ_PROC1 처리기가 FIFO를 읽는다
  irq_set_exclusive_handler(SIO_IRQ_PROC1, core1_fifo_irq);
  irq_set_enabled(SIO_IRQ_PROC1, true);
  core1_irq_ready = 1;
  while (!core1_irq_value) {
    tight_loop_contents();
  }
  irq_set_enabled(SIO_IRQ_PROC1, false);
  irq_remove_handler(SIO_IRQ_PROC1, core1_fifo_irq);
  // lockout: core0이 멈춘 동안 이 카운터가 늘지 않아야 한다
  multicore_lockout_victim_init();
  core1_lockout_ready = 1;
  while (!core1_stop_ticks) {
    core1_ticks++;
  }
  // spinlock
  while (!spin_go) {
    tight_loop_contents();
  }
  for (int i = 0; i < SPIN_COUNT; i++) {
    uint32_t saved = spin_lock_blocking(spin_lock);
    spin_counter++;
    spin_unlock(spin_lock, saved);
  }
  core1_spin_done = 1;
  // divider
  while (!div_go) {
    tight_loop_contents();
  }
  core1_div_errors = divide_errors(0x1234);
  core1_div_done = 1;
  while (true) {
    tight_loop_contents();
  }
}

static void core1_alarm_callback(uint alarm_num) {
  (void)alarm_num;
  alarm_core = (int32_t)get_core_num();
}

// reset_relaunch 뒤의 진입점. core1에서 claim한 타이머 알람의 IRQ는 core1 NVIC에서 처리한다.
static void core1_relaunched(void) {
  multicore_fifo_push_blocking(RELAUNCH_MAGIC);
  int alarm = hardware_alarm_claim_unused(true);
  hardware_alarm_set_callback(alarm, core1_alarm_callback);
  hardware_alarm_set_target(alarm, make_timeout_time_us(100));
  while (true) {
    tight_loop_contents();
  }
}

static void check_launch(void) {
  multicore_launch_core1(core1_main);
  uint32_t core = 0xffffffff;
  if (!multicore_fifo_pop_timeout_us(TIMEOUT_US, &core)) {
    fail("launch", "no reply from core1");
  } else if (core != 1) {
    printf("MC FAIL launch core1 reported core %lu\n", (unsigned long)core);
  } else {
    pass("launch");
  }
}

static void check_fifo(void) {
  for (uint32_t i = 0; i < FIFO_ROUNDS; i++) {
    uint32_t sent = 0x10000 * i + 0x55;
    uint32_t reply;
    if (!multicore_fifo_push_timeout_us(sent, TIMEOUT_US) ||
        !multicore_fifo_pop_timeout_us(TIMEOUT_US, &reply)) {
      fail("fifo", "timeout");
      return;
    }
    if (reply != ~sent) {
      printf("MC FAIL fifo round %lu got 0x%08lx\n", (unsigned long)i, (unsigned long)reply);
      return;
    }
  }
  pass("fifo");
}

static void check_fifo_irq(void) {
  if (!wait_flag(&core1_irq_ready)) {
    fail("fifo_irq", "core1 not ready");
    return;
  }
  multicore_fifo_push_blocking(IRQ_MAGIC);
  if (!wait_flag(&core1_irq_value)) {
    fail("fifo_irq", "handler did not run");
  } else if (core1_irq_value != IRQ_MAGIC) {
    fail("fifo_irq", "wrong value");
  } else {
    pass("fifo_irq");
  }
}

static void check_lockout(void) {
  if (!wait_flag(&core1_lockout_ready)) {
    fail("lockout", "core1 not ready");
    return;
  }
  if (!multicore_lockout_start_timeout_us(TIMEOUT_US)) {
    fail("lockout", "start timeout");
    return;
  }
  uint32_t before = core1_ticks;
  busy_wait_us(200);
  uint32_t during = core1_ticks;
  if (!multicore_lockout_end_timeout_us(TIMEOUT_US)) {
    fail("lockout", "end timeout");
    return;
  }
  busy_wait_us(200);
  uint32_t after = core1_ticks;
  core1_stop_ticks = 1;
  if (during != before) {
    fail("lockout", "core1 ran while locked out");
  } else if (after == during) {
    fail("lockout", "core1 did not resume");
  } else {
    pass("lockout");
  }
}

static void check_spinlock(void) {
  spin_lock = spin_lock_instance(spin_lock_claim_unused(true));
  spin_go = 1;
  for (int i = 0; i < SPIN_COUNT; i++) {
    uint32_t saved = spin_lock_blocking(spin_lock);
    spin_counter++;
    spin_unlock(spin_lock, saved);
  }
  if (!wait_flag(&core1_spin_done)) {
    fail("spinlock", "core1 not done");
  } else if (spin_counter != 2 * SPIN_COUNT) {
    printf("MC FAIL spinlock counter %lu\n", (unsigned long)spin_counter);
  } else {
    pass("spinlock");
  }
}

static void check_divider(void) {
  div_go = 1;
  uint32_t errors = divide_errors(0x9876);
  if (!wait_flag(&core1_div_done)) {
    fail("divider", "core1 not done");
  } else if (errors != 0 || core1_div_errors != 0) {
    printf("MC FAIL divider errors core0 %lu core1 %lu\n", (unsigned long)errors,
           (unsigned long)core1_div_errors);
  } else {
    pass("divider");
  }
}

static void check_reset_relaunch(void) {
  multicore_reset_core1();
  multicore_launch_core1(core1_relaunched);
  uint32_t reply = 0;
  if (!multicore_fifo_pop_timeout_us(TIMEOUT_US, &reply)) {
    fail("reset_relaunch", "no reply from core1");
  } else if (reply != RELAUNCH_MAGIC) {
    fail("reset_relaunch", "wrong reply");
  } else {
    pass("reset_relaunch");
  }
}

static void check_core1_alarm(void) {
  absolute_time_t deadline = make_timeout_time_us(TIMEOUT_US);
  while (alarm_core < 0 && !time_reached(deadline)) {
    tight_loop_contents();
  }
  if (alarm_core < 0) {
    fail("core1_alarm", "alarm did not fire");
  } else if (alarm_core != 1) {
    printf("MC FAIL core1_alarm ran on core %ld\n", (long)alarm_core);
  } else {
    pass("core1_alarm");
  }
}

int main(void) {
  stdio_init_all();
  printf("MC START\n");
  check_launch();
  check_fifo();
  check_fifo_irq();
  check_lockout();
  check_spinlock();
  check_divider();
  check_reset_relaunch();
  check_core1_alarm();
  printf("MC DONE %d/%d\n", passed, TOTAL);
  while (true) {
    tight_loop_contents();
  }
}
