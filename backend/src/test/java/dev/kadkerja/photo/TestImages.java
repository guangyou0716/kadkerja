package dev.kadkerja.photo;

import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import javax.imageio.ImageIO;

/** Made-up images drawn in code (no real photos in the repository). */
public final class TestImages {
  private TestImages() {}

  public static byte[] png(int w, int h) {
    return write(drawn(w, h, BufferedImage.TYPE_INT_ARGB), "png");
  }

  public static byte[] jpeg(int w, int h) {
    return write(drawn(w, h, BufferedImage.TYPE_INT_RGB), "jpeg");
  }

  /** A JPEG with an extra APP1 "Exif" block holding [marker], like a phone's GPS position. */
  public static byte[] jpegWithMetadata(int w, int h, String marker) {
    byte[] plain = jpeg(w, h);
    byte[] payload = ("Exif\0\0" + marker).getBytes(StandardCharsets.ISO_8859_1);
    int len = payload.length + 2;
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    out.write(plain, 0, 2); // SOI
    out.write(0xff);
    out.write(0xe1);
    out.write(len >> 8);
    out.write(len & 0xff);
    out.write(payload, 0, payload.length);
    out.write(plain, 2, plain.length - 2);
    return out.toByteArray();
  }

  /** Colour of the corner block in {@link #jpegWithOrientation}: the stored picture's top-left corner. */
  public static final Color CORNER = new Color(220, 30, 30);

  /**
   * A JPEG as a phone stores it: the pixels as the sensor saw them (a red block in the top-left corner,
   * w/4 x h/4, the rest teal) plus an Exif block whose Orientation says how to turn them.
   */
  public static byte[] jpegWithOrientation(int w, int h, int orientation, boolean littleEndian) {
    BufferedImage img = new BufferedImage(w, h, BufferedImage.TYPE_INT_RGB);
    Graphics2D g = img.createGraphics();
    g.setColor(new Color(15, 118, 110));
    g.fillRect(0, 0, w, h);
    g.setColor(CORNER);
    g.fillRect(0, 0, w / 4, h / 4);
    g.dispose();
    return withApp1(write(img, "jpeg"), exif(orientation, littleEndian), false);
  }

  /** "Exif\0\0" + a TIFF block with one IFD: a camera make entry, then Orientation (SHORT, count 1). */
  public static byte[] exif(int orientation, boolean littleEndian) {
    java.nio.ByteBuffer t = java.nio.ByteBuffer.allocate(6 + 8 + 2 + 2 * 12 + 4 + 8);
    t.put(new byte[] {'E', 'x', 'i', 'f', 0, 0});
    t.order(littleEndian ? java.nio.ByteOrder.LITTLE_ENDIAN : java.nio.ByteOrder.BIG_ENDIAN);
    t.put(littleEndian ? new byte[] {'I', 'I'} : new byte[] {'M', 'M'});
    t.putShort((short) 42);
    t.putInt(8); // first IFD right after the header
    t.putShort((short) 2);
    // 0x010F Make, ASCII, 8 bytes at offset 8 + 2 + 24 + 4 = 38 (after the IFD)
    t.putShort((short) 0x010f).putShort((short) 2).putInt(8).putInt(38);
    // 0x0112 Orientation, SHORT, 1 value in the first two bytes of the value field
    t.putShort((short) 0x0112).putShort((short) 3).putInt(1).putShort((short) orientation).putShort((short) 0);
    t.putInt(0); // no next IFD
    t.put("TESTCAM\0".getBytes(StandardCharsets.ISO_8859_1));
    return t.array();
  }

  /** [plain] with an APP1 block holding [payload], right after SOI or after the first segment (JFIF APP0). */
  public static byte[] withApp1(byte[] plain, byte[] payload, boolean afterFirstSegment) {
    int at = 2;
    if (afterFirstSegment) {
      at = 4 + (((plain[4] & 0xff) << 8) | (plain[5] & 0xff));
    }
    int len = payload.length + 2;
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    out.write(plain, 0, at);
    out.write(0xff);
    out.write(0xe1);
    out.write(len >> 8);
    out.write(len & 0xff);
    out.write(payload, 0, payload.length);
    out.write(plain, at, plain.length - at);
    return out.toByteArray();
  }

  public static BufferedImage read(byte[] bytes) {
    try {
      return ImageIO.read(new java.io.ByteArrayInputStream(bytes));
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }

  private static BufferedImage drawn(int w, int h, int type) {
    BufferedImage img = new BufferedImage(w, h, type);
    Graphics2D g = img.createGraphics();
    g.setColor(new Color(15, 118, 110));
    g.fillRect(0, 0, w / 2, h);
    g.setColor(Color.ORANGE);
    g.fillRect(w / 2, 0, w - w / 2, h);
    g.dispose();
    return img;
  }

  private static byte[] write(BufferedImage img, String format) {
    try {
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      if (!ImageIO.write(img, format, out)) {
        throw new IllegalStateException("no writer for " + format);
      }
      return out.toByteArray();
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }
}
