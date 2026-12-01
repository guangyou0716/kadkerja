package dev.kadkerja.photo;

import static org.assertj.core.api.Assertions.assertThat;

import java.awt.geom.Point2D;
import java.awt.geom.Rectangle2D;
import java.util.Arrays;
import java.util.Random;
import org.junit.jupiter.api.Test;

class ExifOrientationTest {
  private static final byte[] PLAIN = TestImages.jpeg(64, 32);

  private static byte[] withExif(byte[] exif) {
    return TestImages.withApp1(PLAIN, exif, false);
  }

  @Test
  void readsEveryOrientationInBothByteOrders() {
    for (int o = 1; o <= 8; o++) {
      for (boolean little : new boolean[] {true, false}) {
        assertThat(ExifOrientation.of(withExif(TestImages.exif(o, little)))).as("orientation %d little=%s", o, little).isEqualTo(o);
      }
    }
  }

  @Test
  void findsTheExifBlockAfterTheJfifBlockToo() {
    byte[] jpeg = TestImages.withApp1(PLAIN, TestImages.exif(6, false), true);
    assertThat(jpeg[2] & 0xff).isEqualTo(0xff);
    assertThat(jpeg[3] & 0xff).isEqualTo(0xe0); // JFIF APP0 still first
    assertThat(ExifOrientation.of(jpeg)).isEqualTo(6);
  }

  @Test
  void noExifOrNotAJpegMeansAsStored() {
    assertThat(ExifOrientation.of(PLAIN)).isEqualTo(1);
    assertThat(ExifOrientation.of(TestImages.png(20, 20))).isEqualTo(1);
    assertThat(ExifOrientation.of(new byte[0])).isEqualTo(1);
    assertThat(ExifOrientation.of(new byte[] {(byte) 0xff, (byte) 0xd8})).isEqualTo(1);
    // An APP1 that is not Exif (e.g. XMP) is skipped.
    assertThat(ExifOrientation.of(withExif("http://ns.adobe.com/xap/1.0/\0<x/>".getBytes()))).isEqualTo(1);
  }

  @Test
  void unknownValuesAndWrongShapesMeanAsStored() {
    for (int bad : new int[] {0, 9, 255, 0xffff}) {
      assertThat(ExifOrientation.of(withExif(TestImages.exif(bad, true)))).as("value %d", bad).isEqualTo(1);
    }
    byte[] exif = TestImages.exif(6, true);
    int entry = 6 + 8 + 2 + 12; // the Orientation entry (after Make)

    byte[] longType = exif.clone();
    longType[entry + 2] = 4; // LONG instead of SHORT
    assertThat(ExifOrientation.of(withExif(longType))).isEqualTo(1);

    byte[] twoValues = exif.clone();
    twoValues[entry + 4] = 2;
    assertThat(ExifOrientation.of(withExif(twoValues))).isEqualTo(1);

    byte[] byteOrder = exif.clone();
    byteOrder[6] = 'X';
    byteOrder[7] = 'X';
    assertThat(ExifOrientation.of(withExif(byteOrder))).isEqualTo(1);

    byte[] notTiff = exif.clone();
    notTiff[8] = 43;
    assertThat(ExifOrientation.of(withExif(notTiff))).isEqualTo(1);

    byte[] farIfd = exif.clone();
    farIfd[10] = (byte) 0xf0; // first IFD far outside the block
    assertThat(ExifOrientation.of(withExif(farIfd))).isEqualTo(1);

    byte[] negativeIfd = exif.clone();
    negativeIfd[13] = (byte) 0x80; // offset >= 2^31 as unsigned
    assertThat(ExifOrientation.of(withExif(negativeIfd))).isEqualTo(1);

    byte[] manyEntries = exif.clone();
    manyEntries[14] = (byte) 0xff;
    manyEntries[15] = (byte) 0xff; // 65,535 entries claimed, block ends long before
    // The real Orientation entry is still the second one, so it is found before the claimed count runs out.
    assertThat(ExifOrientation.of(withExif(manyEntries))).isEqualTo(6);
    byte[] noOrientation = exif.clone();
    noOrientation[entry] = 0x13; // tag 0x0113: not Orientation
    noOrientation[14] = (byte) 0xff;
    noOrientation[15] = (byte) 0xff;
    assertThat(ExifOrientation.of(withExif(noOrientation))).isEqualTo(1);
  }

  @Test
  void aCutOffFileNeverFailsAndOnlyAWholeBlockCounts() {
    byte[] full = withExif(TestImages.exif(8, false));
    int app1End = 2 + 2 + (((full[4] & 0xff) << 8) | (full[5] & 0xff));
    for (int n = 0; n <= full.length; n++) {
      int o = ExifOrientation.of(Arrays.copyOf(full, n));
      assertThat(o).as("first %d bytes", n).isEqualTo(n >= app1End ? 8 : 1);
    }
  }

  @Test
  void randomDamageNeverFailsAndGivesAValidOrientation() {
    byte[] full = withExif(TestImages.exif(3, true));
    Random random = new Random(20261202L);
    for (int i = 0; i < 5_000; i++) {
      byte[] damaged = full.clone();
      for (int k = 0; k < 1 + random.nextInt(4); k++) {
        damaged[2 + random.nextInt(60)] = (byte) random.nextInt(256); // inside the markers + Exif block
      }
      assertThat(ExifOrientation.of(damaged)).isBetween(1, 8);
    }
  }

  @Test
  void theTransformPutsTheStoredTopLeftCornerWhereTheCameraSays() {
    int w = 40;
    int h = 10;
    // Where the stored top-left pixel ends up in the upright picture, per orientation 1..8.
    String[] corner = {"", "TL", "TR", "BR", "BL", "TL", "TR", "BR", "BL"};
    for (int o = 1; o <= 8; o++) {
      boolean swap = ExifOrientation.swapsSides(o);
      int uw = swap ? h : w;
      int uh = swap ? w : h;
      var t = ExifOrientation.transform(o, w, h);
      // The whole stored picture lands exactly on the upright one.
      Rectangle2D box = t.createTransformedShape(new Rectangle2D.Double(0, 0, w, h)).getBounds2D();
      assertThat(box).as("orientation %d", o).isEqualTo(new Rectangle2D.Double(0, 0, uw, uh));
      Point2D p = t.transform(new Point2D.Double(0.5, 0.5), null);
      String at = (p.getY() < uh / 2.0 ? "T" : "B") + (p.getX() < uw / 2.0 ? "L" : "R");
      assertThat(at).as("orientation %d", o).isEqualTo(corner[o]);
      // The stored top edge runs along the upright picture's side for a quarter turn (5..8).
      Point2D q = t.transform(new Point2D.Double(w - 0.5, 0.5), null);
      boolean alongX = Math.abs(q.getX() - p.getX()) > Math.abs(q.getY() - p.getY());
      assertThat(alongX).as("orientation %d", o).isEqualTo(!swap);
    }
  }
}
