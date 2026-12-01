package dev.kadkerja.stock;

import java.time.Instant;

/** A stock part as the API returns it. retiredAt = null while the part is in use. */
public record PartView(
    long id,
    String sku,
    String name,
    long unitPriceSen,
    int onHand,
    int reorderLevel,
    boolean low,
    boolean retired,
    Instant retiredAt) {
  public static PartView of(Part p) {
    return new PartView(
        p.getId(),
        p.getSku(),
        p.getName(),
        p.getUnitPriceSen(),
        p.getOnHand(),
        p.getReorderLevel(),
        p.low(),
        p.retired(),
        p.getRetiredAt());
  }
}
