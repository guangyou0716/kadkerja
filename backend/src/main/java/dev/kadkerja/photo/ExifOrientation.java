package dev.kadkerja.photo;

import java.awt.geom.AffineTransform;

/**
 * The camera's "Orientation" (EXIF tag 0x0112) in a JPEG. A phone stores the sensor's pixels as they
 * came and only writes down how to turn them; a browser applies that when it shows the original. The
 * stored copy is re-encoded without metadata, so the turn has to be applied to the pixels, or a photo
 * taken upright would show sideways.
 *
 * <p>Only the first IFD of the first "Exif" APP1 block is read, every offset is bounds-checked, and
 * anything unexpected (no Exif, a damaged or cut-off block, an unknown value) means 1 = as stored. It
 * never throws for any input.
 */
public final class ExifOrientation {
  /** As stored: no turn. */
  public static final int NORMAL = 1;

  private static final int TAG_ORIENTATION = 0x0112;
  private static final int TYPE_SHORT = 3;

  private ExifOrientation() {}

  /** The orientation 1..8 written in this JPEG, or {@link #NORMAL}. */
  public static int of(byte[] jpeg) {
    try {
      return find(jpeg);
    } catch (RuntimeException e) {
      // Bounds are checked below; this is only a last guard so a strange file can never fail an upload here.
      return NORMAL;
    }
  }

  private static int find(byte[] b) {
    if (b.length < 4 || u8(b, 0) != 0xff || u8(b, 1) != 0xd8) {
      return NORMAL;
    }
    int p = 2;
    while (p + 4 <= b.length) {
      if (u8(b, p) != 0xff) {
        return NORMAL; // not a marker where one must be: damaged
      }
      int marker = u8(b, p + 1);
      if (marker == 0xff) {
        p++; // fill byte
        continue;
      }
      if (marker == 0xd9 || marker == 0xda) {
        return NORMAL; // end of image / start of the picture data: no Exif before it
      }
      if (marker == 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        p += 2; // markers without a length
        continue;
      }
      int len = u16(b, p + 2, false);
      if (len < 2 || p + 2 + len > b.length) {
        return NORMAL;
      }
      int body = p + 4;
      int bodyLen = len - 2;
      if (marker == 0xe1 && bodyLen >= 6 && isExifHeader(b, body)) {
        return fromTiff(b, body + 6, bodyLen - 6);
      }
      p += 2 + len;
    }
    return NORMAL;
  }

  private static boolean isExifHeader(byte[] b, int at) {
    return b[at] == 'E' && b[at + 1] == 'x' && b[at + 2] == 'i' && b[at + 3] == 'f' && b[at + 4] == 0 && b[at + 5] == 0;
  }

  /** The TIFF structure inside the Exif block: [start, start + len). Offsets count from start. */
  private static int fromTiff(byte[] b, int start, int len) {
    if (len < 8) {
      return NORMAL;
    }
    boolean little;
    if (b[start] == 'I' && b[start + 1] == 'I') {
      little = true;
    } else if (b[start] == 'M' && b[start + 1] == 'M') {
      little = false;
    } else {
      return NORMAL;
    }
    if (u16(b, start + 2, little) != 42) {
      return NORMAL;
    }
    long ifd = u32(b, start + 4, little);
    if (ifd < 8 || ifd + 2 > len) {
      return NORMAL;
    }
    int ifdAt = start + (int) ifd;
    int entries = u16(b, ifdAt, little);
    for (int i = 0; i < entries; i++) {
      int e = ifdAt + 2 + i * 12;
      if (e + 12 > start + len) {
        return NORMAL;
      }
      if (u16(b, e, little) != TAG_ORIENTATION) {
        continue;
      }
      if (u16(b, e + 2, little) != TYPE_SHORT || u32(b, e + 4, little) != 1) {
        return NORMAL;
      }
      int value = u16(b, e + 8, little); // a single SHORT sits in the first two bytes of the value field
      return value >= 1 && value <= 8 ? value : NORMAL;
    }
    return NORMAL;
  }

  /** Whether the picture's width and height trade places when turned (5..8 = a quarter turn). */
  public static boolean swapsSides(int orientation) {
    return orientation >= 5 && orientation <= 8;
  }

  /**
   * Maps a {@code w} x {@code h} stored picture onto the upright picture ({@code h} x {@code w} when
   * {@link #swapsSides}), pixel edges onto pixel edges.
   */
  public static AffineTransform transform(int orientation, int w, int h) {
    // new AffineTransform(m00, m10, m01, m11, m02, m12): x' = m00 x + m01 y + m02, y' = m10 x + m11 y + m12
    return switch (orientation) {
      case 2 -> new AffineTransform(-1, 0, 0, 1, w, 0); // mirrored left-right
      case 3 -> new AffineTransform(-1, 0, 0, -1, w, h); // upside down
      case 4 -> new AffineTransform(1, 0, 0, -1, 0, h); // mirrored top-bottom
      case 5 -> new AffineTransform(0, 1, 1, 0, 0, 0); // transposed
      case 6 -> new AffineTransform(0, 1, -1, 0, h, 0); // needs a quarter turn clockwise
      case 7 -> new AffineTransform(0, -1, -1, 0, h, w); // transverse
      case 8 -> new AffineTransform(0, -1, 1, 0, 0, w); // needs a quarter turn anticlockwise
      default -> new AffineTransform();
    };
  }

  private static int u8(byte[] b, int i) {
    return b[i] & 0xff;
  }

  private static int u16(byte[] b, int i, boolean little) {
    if (i < 0 || i + 2 > b.length) {
      throw new IndexOutOfBoundsException();
    }
    return little ? u8(b, i) | (u8(b, i + 1) << 8) : (u8(b, i) << 8) | u8(b, i + 1);
  }

  private static long u32(byte[] b, int i, boolean little) {
    if (i < 0 || i + 4 > b.length) {
      throw new IndexOutOfBoundsException();
    }
    long v =
        little
            ? u8(b, i) | (u8(b, i + 1) << 8) | (u8(b, i + 2) << 16) | ((long) u8(b, i + 3) << 24)
            : ((long) u8(b, i) << 24) | (u8(b, i + 1) << 16) | (u8(b, i + 2) << 8) | u8(b, i + 3);
    return v;
  }
}
