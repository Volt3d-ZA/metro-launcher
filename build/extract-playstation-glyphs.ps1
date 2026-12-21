# Extracts the individual PlayStation button glyphs from the controller sheet
# (build/controllers/playstation-sheet.png) into transparent PNGs under
# src/assets/controllers/playstation/ for use in MetroX controller hints.
#
# The sheet's icons are white silhouettes painted over a diagonal blue stripe
# backdrop, so the extraction uses the red channel (blue stripes have R<=67,
# white is 255) as the alpha matte and writes pure white pixels.
#
# Re-run after replacing the sheet:
#   powershell -NoProfile -ExecutionPolicy Bypass -File build/extract-playstation-glyphs.ps1
param(
  [string]$Source = (Join-Path $PSScriptRoot 'controllers\playstation-sheet.png'),
  [string]$OutDir = (Join-Path $PSScriptRoot '..\src\assets\controllers\playstation')
)

Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

public class PlayStationGlyphSheet
{
  // Output height in device-independent pixels (the hints render at 20-24px,
  // so 128 keeps the art crisp on high-DPI displays).
  const int TARGET_H = 128;
  const int PAD = 5;

  // Alpha matte from the red channel: the backdrop stripes are R 48-67,
  // the icons are pure white. Values at or below the stripe range are clear.
  const double ALPHA_FLOOR = 68;
  const double INK_MIN = 100;

  static int Clamp(int value, int min, int max)
  {
    return value < min ? min : (value > max ? max : value);
  }

  static double SourceAlpha(int r)
  {
    double a = (r - ALPHA_FLOOR) / (255 - ALPHA_FLOOR);
    if (a < 0) a = 0;
    if (a > 1) a = 1;
    return a;
  }

  public static string Export(string srcPath, string outDir)
  {
    Directory.CreateDirectory(outDir);
    using (Bitmap src = new Bitmap(srcPath))
    {
      int sw = src.Width, sh = src.Height;
      if (sw != 1575 || sh != 1250)
        throw new InvalidOperationException("Expected the 1575x1250 PlayStation glyph sheet, got " + sw + "x" + sh);

      Rectangle rect = new Rectangle(0, 0, sw, sh);
      BitmapData data = src.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
      byte[] bytes = new byte[data.Stride * sh];
      Marshal.Copy(data.Scan0, bytes, 0, bytes.Length);
      src.UnlockBits(data);
      int stride = data.Stride;

      // Search windows [x0, y0, x1, y1] (exclusive) around each icon, laid out
      // in the same order as the sheet artwork. The tight bounds are found
      // automatically so the exported glyphs are consistently centred.
      string[] names = new string[] {
        "cross", "circle", "square", "triangle", "r2", "r1", "l2", "l1",
        "dpad", "dpad-left", "dpad-up", "dpad-right", "dpad-down",
        "lstick", "lstick-all", "lstick-horizontal", "lstick-vertical",
        "lstick-left", "lstick-up", "lstick-right", "lstick-down", "l3",
        "rstick", "rstick-all", "rstick-horizontal", "rstick-vertical",
        "rstick-left", "rstick-up", "rstick-right", "rstick-down", "r3",
        "options", "create", "ps",
        "touchpad-left", "touchpad-up", "touchpad-right", "touchpad-down", "touchpad-click"
      };
      int[][] regions = new int[][] {
        new int[] {   50,  236,  176,  360 },
        new int[] {  215,  236,  340,  360 },
        new int[] {  380,  236,  505,  360 },
        new int[] {  552,  236,  678,  360 },
        new int[] {  735,  240,  848,  356 },
        new int[] {  900,  250, 1035,  340 },
        new int[] { 1085,  240, 1198,  356 },
        new int[] { 1246,  250, 1390,  342 },

        new int[] {   48,  408,  178,  537 },
        new int[] {  212,  408,  342,  537 },
        new int[] {  377,  408,  507,  537 },
        new int[] {  549,  408,  679,  537 },
        new int[] {  719,  408,  849,  537 },

        new int[] {   52,  592,  174,  716 },
        new int[] {  194,  570,  360,  738 },
        new int[] {  358,  592,  526,  716 },
        new int[] {  546,  570,  668,  738 },
        new int[] {  692,  592,  834,  716 },
        new int[] {  878,  570, 1000,  716 },
        new int[] { 1050,  592, 1196,  716 },
        new int[] { 1220,  592, 1342,  738 },
        new int[] { 1378,  596, 1524,  714 },

        new int[] {   52,  774,  174,  898 },
        new int[] {  194,  752,  360,  920 },
        new int[] {  358,  774,  526,  898 },
        new int[] {  546,  752,  668,  920 },
        new int[] {  692,  774,  834,  898 },
        new int[] {  878,  752, 1000,  898 },
        new int[] { 1050,  774, 1196,  898 },
        new int[] { 1220,  774, 1342,  920 },
        new int[] { 1378,  778, 1524,  896 },

        new int[] {   76,  948,  152, 1090 },
        new int[] {  234,  946,  328, 1090 },
        new int[] {  370,  956,  524, 1084 },
        new int[] {  532,  970,  690, 1068 },
        new int[] {  695,  970,  853, 1068 },
        new int[] {  861,  970, 1019, 1068 },
        new int[] { 1033,  970, 1191, 1068 },
        new int[] { 1196,  956, 1362, 1074 }
      };

      string report = "";
      for (int n = 0; n < names.Length; n++)
      {
        int rx0 = regions[n][0], ry0 = regions[n][1], rx1 = regions[n][2], ry1 = regions[n][3];
        int minx = rx1, miny = ry1, maxx = rx0 - 1, maxy = ry0 - 1;
        for (int y = ry0; y < ry1; y++)
        {
          for (int x = rx0; x < rx1; x++)
          {
            int si = y * stride + x * 4;
            if (bytes[si + 2] >= INK_MIN)
            {
              if (x < minx) minx = x;
              if (x > maxx) maxx = x;
              if (y < miny) miny = y;
              if (y > maxy) maxy = y;
            }
          }
        }
        if (maxx < minx || maxy < miny)
          throw new InvalidOperationException("No artwork found for " + names[n]);

        int bx = minx, by = miny, bw = maxx - minx + 1, bh = maxy - miny + 1;
        int innerH = TARGET_H - 2 * PAD;
        int innerW = (int)Math.Round(bw * (double)innerH / bh);
        int ow = innerW + 2 * PAD;
        int oh = TARGET_H;

        Bitmap outBmp = new Bitmap(ow, oh, PixelFormat.Format32bppArgb);
        BitmapData outData = outBmp.LockBits(
          new Rectangle(0, 0, ow, oh), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
        byte[] outBytes = new byte[outData.Stride * oh];

        for (int oy = 0; oy < oh; oy++)
        {
          for (int ox = 0; ox < ow; ox++)
          {
            int oi = oy * outData.Stride + ox * 4;
            // Transparent padding keeps every glyph clear of the image edges.
            if (ox < PAD || ox >= PAD + innerW || oy < PAD || oy >= PAD + innerH) continue;

            double fx0 = bx + (ox - PAD) * (double)bw / innerW;
            double fx1 = bx + (ox - PAD + 1) * (double)bw / innerW;
            double fy0 = by + (oy - PAD) * (double)bh / innerH;
            double fy1 = by + (oy - PAD + 1) * (double)bh / innerH;
            int ix0 = (int)Math.Floor(fx0), ix1 = (int)Math.Ceiling(fx1);
            int iy0 = (int)Math.Floor(fy0), iy1 = (int)Math.Ceiling(fy1);

            double total = 0, covered = 0;
            for (int sy = iy0; sy < iy1; sy++)
            {
              if (sy < 0 || sy >= sh) continue;
              double wy = Math.Min(sy + 1, fy1) - Math.Max(sy, fy0);
              if (wy <= 0) continue;
              for (int sx = ix0; sx < ix1; sx++)
              {
                if (sx < 0 || sx >= sw) continue;
                double wx = Math.Min(sx + 1, fx1) - Math.Max(sx, fx0);
                if (wx <= 0) continue;
                double weight = wx * wy;
                total += weight;
                int si = sy * stride + sx * 4;
                covered += weight * SourceAlpha(bytes[si + 2]);
              }
            }

            if (total <= 0 || covered <= 0) continue;
            outBytes[oi]     = 255;
            outBytes[oi + 1] = 255;
            outBytes[oi + 2] = 255;
            outBytes[oi + 3] = (byte)Clamp((int)Math.Round(255 * covered / total), 0, 255);
          }
        }

        Marshal.Copy(outBytes, 0, outData.Scan0, outBytes.Length);
        outBmp.UnlockBits(outData);
        string outPath = Path.Combine(outDir, names[n] + ".png");
        outBmp.Save(outPath, ImageFormat.Png);
        outBmp.Dispose();
        report += String.Format("{0}: source {1},{2} {3}x{4} -> {5}x{6}\n", names[n], bx, by, bw, bh, ow, oh);
      }
      return report;
    }
  }
}
"@

$resolvedOut = [System.IO.Path]::GetFullPath($OutDir)
if (-not (Test-Path $Source)) {
  throw "Source sheet not found: $Source"
}
$result = [PlayStationGlyphSheet]::Export($Source, $resolvedOut)
Write-Output $result
Write-Output "Exported to $resolvedOut"
