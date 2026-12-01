package dev.kadkerja.stock;

import dev.kadkerja.job.JobCard;
import dev.kadkerja.job.NotFoundException;
import dev.kadkerja.job.QuoteLine;
import dev.kadkerja.job.RuleException;
import dev.kadkerja.staff.FieldException;
import java.time.Clock;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.springframework.data.domain.Limit;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** The parts shelf: what is in stock, and every change to it. */
@Service
@Transactional
public class StockService {
  /** How much history one request returns. */
  static final int HISTORY_LIMIT = 50;

  private final PartRepository parts;
  private final StockMovementRepository movements;
  private final Clock clock;

  public StockService(PartRepository parts, StockMovementRepository movements, Clock clock) {
    this.parts = parts;
    this.movements = movements;
    this.clock = clock;
  }

  @Transactional(readOnly = true)
  public List<PartView> list() {
    return parts.findAllByOrderBySkuAsc().stream().map(PartView::of).toList();
  }

  /** A part used in a quote line. Unknown ids are refused before anything is changed. */
  @Transactional(readOnly = true)
  public Part find(long id) {
    return parts.findById(id).orElseThrow(() -> new NotFoundException("There is no stock part " + id + "."));
  }

  /**
   * A part for a new quote line: it must exist and be in use. A retired part stays on the lines
   * that already use it (and is still taken when such a quote is approved), but is not quoted again.
   */
  @Transactional(readOnly = true)
  public Part findForNewLine(long id) {
    Part part = find(id);
    if (part.retired()) {
      throw new RuleException(
          "Part " + part.getSku() + " is retired. Bring it back on the Parts page before quoting it.");
    }
    return part;
  }

  public PartView create(String sku, String name, long unitPriceSen, int onHand, int reorderLevel, String by) {
    String normalized = Part.normalizeSku(sku);
    if (parts.existsBySku(normalized)) {
      throw new FieldException(HttpStatus.CONFLICT, "sku", "this part number is already in stock");
    }
    Part part = parts.saveAndFlush(new Part(normalized, name, unitPriceSen, onHand, reorderLevel));
    if (onHand != 0) {
      movements.save(new StockMovement(part, null, onHand, StockMovement.Reason.COUNTED, clock.instant(), by));
    }
    return PartView.of(part);
  }

  public PartView receive(long id, int quantity, String by) {
    Part part = locked(id);
    part.receive(quantity);
    movements.save(new StockMovement(part, null, quantity, StockMovement.Reason.RECEIVED, clock.instant(), by));
    return PartView.of(parts.saveAndFlush(part));
  }

  public PartView count(long id, int counted, String by) {
    Part part = locked(id);
    int change = part.count(counted);
    if (change != 0) {
      movements.save(new StockMovement(part, null, change, StockMovement.Reason.COUNTED, clock.instant(), by));
    }
    return PartView.of(parts.saveAndFlush(part));
  }

  /** New name, price and low level for a part (retired or not). */
  public PartView edit(long id, String name, long unitPriceSen, int reorderLevel) {
    Part part = locked(id);
    part.edit(name, unitPriceSen, reorderLevel);
    return PartView.of(parts.saveAndFlush(part));
  }

  /** Stop offering the part for new quote lines. Its count, history and old lines stay. */
  public PartView retire(long id) {
    Part part = locked(id);
    part.retire(clock.instant());
    return PartView.of(parts.saveAndFlush(part));
  }

  public PartView unretire(long id) {
    Part part = locked(id);
    part.unretire();
    return PartView.of(parts.saveAndFlush(part));
  }

  @Transactional(readOnly = true)
  public List<MovementView> history(long id) {
    find(id);
    return movements.findByPartIdOrderByIdDesc(id, Limit.of(HISTORY_LIMIT)).stream()
        .map(MovementView::of)
        .toList();
  }

  /**
   * The quote has just been approved: take its stock parts off the shelf, in the same
   * transaction as the approval (both happen or neither). Runs at most once per job: a job
   * that already has parts taken is left alone. by = staff name, or null for the customer.
   */
  @Transactional(propagation = Propagation.MANDATORY)
  public void takeForApprovedQuote(JobCard job, String by) {
    if (movements.existsByJobCardIdAndReason(job.getId(), StockMovement.Reason.TAKEN)) {
      return;
    }
    Map<Long, Integer> wanted = new TreeMap<>();
    for (QuoteLine line : job.getLines()) {
      if (line.getPart() != null) {
        wanted.merge(line.getPart().getId(), line.getQuantity(), Math::addExact);
      }
    }
    if (wanted.isEmpty()) {
      return;
    }
    var now = clock.instant();
    for (Part part : parts.lockAll(wanted.keySet())) {
      int quantity = wanted.get(part.getId());
      part.take(quantity);
      movements.save(new StockMovement(part, job, -quantity, StockMovement.Reason.TAKEN, now, by));
    }
  }

  private Part locked(long id) {
    return parts.lock(id).orElseThrow(() -> new NotFoundException("There is no stock part " + id + "."));
  }
}
