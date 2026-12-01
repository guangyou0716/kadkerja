package dev.kadkerja.stock;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.kadkerja.job.RuleException;
import java.time.Instant;
import org.junit.jupiter.api.Test;

class PartTest {
  @Test
  void partNumbersAreTrimmedAndUpperCase() {
    assertThat(new Part("  bp-001 ", "Pads", 100, 0, 0).getSku()).isEqualTo("BP-001");
  }

  @Test
  void takingMayGoBelowZeroAndLowMeansAtOrBelowTheReorderLevel() {
    Part p = new Part("BP", "Pads", 100, 3, 2);
    assertThat(p.low()).isFalse();
    p.take(1);
    assertThat(p.getOnHand()).isEqualTo(2);
    assertThat(p.low()).isTrue();
    p.take(4);
    assertThat(p.getOnHand()).isEqualTo(-2);
    assertThatThrownBy(() -> p.take(0)).isInstanceOf(IllegalArgumentException.class);
  }

  @Test
  void receiveAddsAndACountSetsAndReportsTheDifference() {
    Part p = new Part("BP", "Pads", 100, -2, 0);
    p.receive(5);
    assertThat(p.getOnHand()).isEqualTo(3);
    assertThat(p.count(10)).isEqualTo(7);
    assertThat(p.count(10)).isZero();
    assertThatThrownBy(() -> p.receive(0)).isInstanceOf(RuleException.class);
    assertThatThrownBy(() -> p.count(-1)).isInstanceOf(RuleException.class);
    assertThat(p.getOnHand()).isEqualTo(10);
  }

  @Test
  void anEditChangesNamePriceAndLowLevelButNotThePartNumberOrCount() {
    Part p = new Part("BP", "Pads", 100, 3, 0);
    p.edit("Front pads", 250, 3);
    assertThat(p.getName()).isEqualTo("Front pads");
    assertThat(p.getUnitPriceSen()).isEqualTo(250);
    assertThat(p.getReorderLevel()).isEqualTo(3);
    assertThat(p.getSku()).isEqualTo("BP");
    assertThat(p.getOnHand()).isEqualTo(3);
    assertThat(p.low()).isTrue();
    assertThatThrownBy(() -> p.edit("X", -1, 0)).isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(() -> p.edit("X", 0, -1)).isInstanceOf(IllegalArgumentException.class);
    assertThat(p.getName()).isEqualTo("Front pads");
  }

  @Test
  void retiringKeepsTheFirstDateAndUnretiringClearsIt() {
    Part p = new Part("BP", "Pads", 100, 3, 0);
    assertThat(p.retired()).isFalse();
    Instant first = Instant.parse("2026-12-01T00:00:00Z");
    p.retire(first);
    p.retire(first.plusSeconds(60));
    assertThat(p.retired()).isTrue();
    assertThat(p.getRetiredAt()).isEqualTo(first);
    p.unretire();
    assertThat(p.retired()).isFalse();
    assertThat(p.getRetiredAt()).isNull();
    // A retired part can still be taken (for a quote written before it was retired).
    p.retire(first);
    p.take(5);
    assertThat(p.getOnHand()).isEqualTo(-2);
  }
}
