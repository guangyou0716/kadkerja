package dev.kadkerja.stock;

import dev.kadkerja.job.RuleException;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.time.Instant;
import java.util.Locale;

/**
 * A part the workshop keeps on the shelf. The count changes only through the methods here, and
 * every change is written down as a {@link StockMovement} by {@link StockService}.
 */
@Entity
@Table(name = "part")
public class Part {
  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @Version private long version;

  @Column(nullable = false, unique = true, length = 30)
  private String sku;

  @Column(nullable = false, length = 200)
  private String name;

  @Column(name = "unit_price_sen", nullable = false)
  private long unitPriceSen;

  /** Below zero = that many still to order (taken for approved jobs before they arrived). */
  @Column(name = "on_hand", nullable = false)
  private int onHand;

  /** At or below this count the part shows as "low". */
  @Column(name = "reorder_level", nullable = false)
  private int reorderLevel;

  /** When the part was retired (no longer offered for new quote lines), or null while in use. */
  @Column(name = "retired_at")
  private Instant retiredAt;

  protected Part() {}

  public Part(String sku, String name, long unitPriceSen, int onHand, int reorderLevel) {
    this.sku = normalizeSku(sku);
    this.name = name;
    this.unitPriceSen = unitPriceSen;
    this.onHand = onHand;
    this.reorderLevel = reorderLevel;
  }

  /** " bp-001 " and "BP-001" are the same part number. */
  public static String normalizeSku(String sku) {
    return sku.trim().toUpperCase(Locale.ROOT);
  }

  /** Taken off the shelf for an approved job. May leave the count below zero. */
  void take(int quantity) {
    if (quantity <= 0) {
      throw new IllegalArgumentException("quantity must be positive");
    }
    onHand = Math.subtractExact(onHand, quantity);
  }

  void receive(int quantity) {
    if (quantity <= 0) {
      throw new RuleException("Receive at least 1.");
    }
    onHand = Math.addExact(onHand, quantity);
  }

  /** A stocktake: the shelf has this many. Returns the difference from the old count. */
  int count(int counted) {
    if (counted < 0) {
      throw new RuleException("A count cannot be below zero.");
    }
    int change = counted - onHand;
    onHand = counted;
    return change;
  }

  /**
   * New name, price and low level. The part number and the count do not change here (the count
   * changes only by receiving, counting or approving). Quote lines already written keep their
   * own description and price.
   */
  void edit(String name, long unitPriceSen, int reorderLevel) {
    if (unitPriceSen < 0 || reorderLevel < 0) {
      throw new IllegalArgumentException("price and low level cannot be below zero");
    }
    this.name = name;
    this.unitPriceSen = unitPriceSen;
    this.reorderLevel = reorderLevel;
  }

  /** No longer offered for new quote lines. Retiring a retired part keeps the first date. */
  void retire(Instant at) {
    if (retiredAt == null) {
      retiredAt = at;
    }
  }

  void unretire() {
    retiredAt = null;
  }

  public boolean retired() {
    return retiredAt != null;
  }

  public Instant getRetiredAt() {
    return retiredAt;
  }

  public boolean low() {
    return onHand <= reorderLevel;
  }

  public Long getId() {
    return id;
  }

  public String getSku() {
    return sku;
  }

  public String getName() {
    return name;
  }

  public long getUnitPriceSen() {
    return unitPriceSen;
  }

  public int getOnHand() {
    return onHand;
  }

  public int getReorderLevel() {
    return reorderLevel;
  }
}
