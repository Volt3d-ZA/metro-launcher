# Extracts the individual Xbox button glyphs from the controller sheet
# (build/controllers/xbox-sheet.png) into transparent PNGs under
# src/assets/controllers/xbox/ for use in MetroX controller hints.
#
# Re-run after replacing the sheet:
#   powershell -NoProfile -ExecutionPolicy Bypass -File build/extract-xbox-glyphs.ps1
param(
  [string]$Source = (Join-Path $PSScriptRoot 'controllers\xbox-sheet.png'),
  [string]$OutDir = (Join-Path $PSScriptRoot '..\src\assets\controllers\xbox')
)

Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

public class XboxGlyphSheet
{
  // The sheet sits on a flat #ACACAC backdrop; anything further than this
  // from that grey counts as part of the button artwork.
  const int BG = 172;
  const double FG_DISTANCE = 48;

  // Output height in device-independent pixels (the hints render at 20-24px,
  // so 128 keeps the art crisp on high-DPI displays).
  const int TARGET_H = 128;
  const int PAD = 5;

  static double Smooth(double edge0, double edge1, double value)
  {
    double t = (value - edge0) / (edge1 - edge0);
    if (t < 0) t = 0;
    if (t > 1) t = 1;
    return t * t * (3 - 2 * t);
  }

  static int Clamp(int value, int min, int max)
  {
    return value < min ? min : (value > max ? max : value);
  }

  public static string Export(string srcPath, string outDir)
  {
    Directory.CreateDirectory(outDir);
    using (Bitmap src = new Bitmap(srcPath))
    {
      int sw = src.Width, sh = src.Height;
      if (sw != 2000 || sh != 2000)
        throw new InvalidOperationException("Expected the 2000x2000 Xbox glyph sheet, got " + sw + "x" + sh);

      Rectangle rect = new Rectangle(0, 0, sw, sh);
      BitmapData data = src.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
      byte[] bytes = new byte[data.Stride * sh];
      Marshal.Copy(data.Scan0, bytes, 0, bytes.Length);
      src.UnlockBits(data);

      // Bounding boxes [x, y, w, h] of each button component on the sheet,
      // in the same order the artwork is laid out.
      string[] names = new string[] {
        "y", "x", "a", "b",
        "l3", "r3", "lt", "rt",
        "view", "menu", "lb", "rb",
        "dpad-up", "dpad-down", "dpad-left", "dpad-right"
      };
      int[][] boxes = new int[][] {
        new int[] {   77,   31, 435, 435 },
        new int[] {  555,   31, 435, 435 },
        new int[] { 1030,   31, 435, 435 },
        new int[] { 1505,   31, 435, 435 },
        new int[] {   73,  537, 484, 484 },
        new int[] {  609,  537, 484, 484 },
        new int[] { 1177,  569, 328, 421 },
        new int[] { 1589,  569, 328, 421 },
        new int[] {   75, 1071, 416, 416 },
        new int[] {  511, 1068, 423, 423 },
        new int[] { 1030, 1021, 527, 259 },
        new int[] { 1320, 1245, 563, 277 },
        new int[] {  114, 1572, 409, 409 },
        new int[] {  540, 1572, 409, 409 },
        new int[] {  978, 1572, 409, 409 },
        new int[] { 1397, 1572, 409, 409 }
      };

      string report = "";
      for (int n = 0; n < names.Length; n++)
      {
        int x = boxes[n][0], y = boxes[n][1], w = boxes[n][2], h = boxes[n][3];
        int innerH = TARGET_H - 2 * PAD;
        int innerW = (int)Math.Round(w * (double)innerH / h);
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

            double fx0 = x + (ox - PAD) * (double)w / innerW;
            double fx1 = x + (ox - PAD + 1) * (double)w / innerW;
            double fy0 = y + (oy - PAD) * (double)h / innerH;
            double fy1 = y + (oy - PAD + 1) * (double)h / innerH;
            int ix0 = (int)Math.Floor(fx0), ix1 = (int)Math.Ceiling(fx1);
            int iy0 = (int)Math.Floor(fy0), iy1 = (int)Math.Ceiling(fy1);

            double total = 0, covered = 0, rSum = 0, gSum = 0, bSum = 0;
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

                int si = (sy * sw + sx) * 4;
                int b = bytes[si], g = bytes[si + 1], r = bytes[si + 2];
                double dr = r - BG, dg = g - BG, db = b - BG;
                double distance = Math.Sqrt(dr * dr + dg * dg + db * db);
                // Soft coverage keeps anti-aliased edges smooth.
                double cover = Smooth(FG_DISTANCE * 0.55, FG_DISTANCE, distance);
                if (cover <= 0) continue;
                covered += weight * cover;
                rSum += r * weight * cover;
                gSum += g * weight * cover;
                bSum += b * weight * cover;
              }
            }

            if (total <= 0 || covered <= 0) continue;
            outBytes[oi]     = (byte)Math.Round(bSum / covered);
            outBytes[oi + 1] = (byte)Math.Round(gSum / covered);
            outBytes[oi + 2] = (byte)Math.Round(rSum / covered);
            outBytes[oi + 3] = (byte)Math.Round(255 * covered / total);
          }
        }

        Marshal.Copy(outBytes, 0, outData.Scan0, outBytes.Length);
        outBmp.UnlockBits(outData);
        string outPath = Path.Combine(outDir, names[n] + ".png");
        outBmp.Save(outPath, ImageFormat.Png);
        outBmp.Dispose();
        report += String.Format("{0}: {1}x{2}\n", names[n], ow, oh);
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
$result = [XboxGlyphSheet]::Export($Source, $resolvedOut)
Write-Output $result
Write-Output "Exported to $resolvedOut"
