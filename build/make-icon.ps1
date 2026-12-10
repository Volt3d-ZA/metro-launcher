Add-Type -AssemblyName System.Drawing

Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;

public static class MetroIconMaker
{
    public static void Make(string sourcePath, string outputPath)
    {
        var sizes = new[] { 16, 24, 32, 48, 64, 128, 256 };
        var images = new List<byte[]>();

        using (var source = new Bitmap(sourcePath))
        {
            foreach (var size in sizes)
            {
                using (var bitmap = new Bitmap(size, size, PixelFormat.Format32bppArgb))
                {
                    using (var graphics = Graphics.FromImage(bitmap))
                    {
                        graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
                        graphics.SmoothingMode = SmoothingMode.HighQuality;
                        graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
                        graphics.CompositingQuality = CompositingQuality.HighQuality;
                        graphics.DrawImage(
                            source,
                            new Rectangle(0, 0, size, size),
                            new Rectangle(0, 0, source.Width, source.Height),
                            GraphicsUnit.Pixel);
                    }

                    using (var stream = new MemoryStream())
                    {
                        bitmap.Save(stream, ImageFormat.Png);
                        images.Add(stream.ToArray());
                    }
                }
            }
        }

        using (var stream = File.Create(outputPath))
        using (var writer = new BinaryWriter(stream))
        {
            writer.Write((ushort)0);
            writer.Write((ushort)1);
            writer.Write((ushort)images.Count);

            var offset = 6 + (16 * images.Count);
            for (var i = 0; i < images.Count; i++)
            {
                var size = sizes[i];
                writer.Write((byte)(size == 256 ? 0 : size));
                writer.Write((byte)(size == 256 ? 0 : size));
                writer.Write((byte)0);
                writer.Write((byte)0);
                writer.Write((ushort)1);
                writer.Write((ushort)32);
                writer.Write((uint)images[i].Length);
                writer.Write((uint)offset);
                offset += images[i].Length;
            }

            foreach (var image in images)
            {
                writer.Write(image);
            }
        }
    }
}
'@

$root = Split-Path -Parent $PSScriptRoot
[MetroIconMaker]::Make(
    (Join-Path $root 'build\icon.png'),
    (Join-Path $root 'build\icon.ico')
)
