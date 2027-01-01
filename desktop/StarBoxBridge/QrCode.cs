/*
 * QR Code generator library (C# adaptation for StarBridge)
 *
 * Copyright (c) Project Nayuki. (MIT License)
 * https://www.nayuki.io/page/qr-code-generator-library
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of
 * this software and associated documentation files (the "Software"), to deal in
 * the Software without restriction, including without limitation the rights to
 * use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
 * the Software, and to permit persons to whom the Software is furnished to do so,
 * subject to the following conditions:
 * - The above copyright notice and this permission notice shall be included in
 *   all copies or substantial portions of the Software.
 * - The Software is provided "as is", without warranty of any kind, express or
 *   implied, including but not limited to the warranties of merchantability,
 *   fitness for a particular purpose and noninfringement. In no event shall the
 *   authors or copyright holders be liable for any claim, damages or other
 *   liability, whether in an action of contract, tort or otherwise, arising from,
 *   out of or in connection with the Software or the use or other dealings in the
 *   Software.
 *
 * This file is a compact C# port of Nayuki's TypeScript reference
 * (typescript-javascript/qrcodegen.ts), reduced to byte-mode text encoding.
 * It supports all QR Code Model 2 versions (1..40) and all four ECC levels.
 * StarBridge uses it to encode the plain LAN WebLink for the iOS camera entry.
 */

using System;
using System.Collections.Generic;
using System.Text;

namespace StarBoxBridge;

/// <summary>Minimal, dependency-free QR Code Model 2 encoder (byte mode).</summary>
public sealed class QrCode
{
    public enum EccLevel { Low = 0, Medium = 1, Quartile = 2, High = 3 }

    public const int MinVersion = 1;
    public const int MaxVersion = 40;
    const int PenaltyN1 = 3, PenaltyN2 = 3, PenaltyN3 = 40, PenaltyN4 = 10;

    // Indexed by [ecc ordinal][version]; index 0 is a padding entry.
    static readonly int[][] EccCodewordsPerBlock =
    {
        new[] { -1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30 },
        new[] { -1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28 },
        new[] { -1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30 },
        new[] { -1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30 },
    };
    static readonly int[][] NumErrorCorrectionBlocks =
    {
        new[] { -1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25 },
        new[] { -1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49 },
        new[] { -1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68 },
        new[] { -1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81 },
    };

    public int Version { get; }
    public int Size { get; }
    public int Mask { get; }
    public EccLevel ErrorCorrectionLevel { get; }

    readonly bool[,] modules;
    bool[,] isFunction;

    /// <summary>Encodes UTF-8 text as a byte-mode segment, choosing the smallest version.</summary>
    public static QrCode EncodeText(string text, EccLevel ecl)
    {
        var segment = new Segment(Encoding.UTF8.GetBytes(text ?? ""));
        return EncodeSegments(new List<Segment> { segment }, ecl, MinVersion, MaxVersion, -1, true);
    }

    static QrCode EncodeSegments(List<Segment> segs, EccLevel ecl, int minVersion, int maxVersion, int mask, bool boostEcl)
    {
        if (!(MinVersion <= minVersion && minVersion <= maxVersion && maxVersion <= MaxVersion) || mask < -1 || mask > 7)
            throw new ArgumentOutOfRangeException(nameof(minVersion));
        int version;
        int dataUsedBits;
        for (version = minVersion; ; version++)
        {
            int dataCapacityBits = GetNumDataCodewords(version, ecl) * 8;
            int usedBits = Segment.GetTotalBits(segs, version);
            if (usedBits <= dataCapacityBits) { dataUsedBits = usedBits; break; }
            if (version >= maxVersion) throw new ArgumentException("QR payload is too long");
        }
        if (boostEcl)
        {
            foreach (var candidate in new[] { EccLevel.Medium, EccLevel.Quartile, EccLevel.High })
                if (dataUsedBits <= GetNumDataCodewords(version, candidate) * 8) ecl = candidate;
        }
        var bb = new List<int>();
        foreach (var seg in segs)
        {
            AppendBits(seg.ModeBits, 4, bb);
            AppendBits(seg.NumChars, seg.NumCharCountBits(version), bb);
            foreach (int bit in seg.BitData) bb.Add(bit);
        }
        if (bb.Count != dataUsedBits) throw new InvalidOperationException("QR bit count mismatch");
        int capacity = GetNumDataCodewords(version, ecl) * 8;
        AppendBits(0, Math.Min(4, capacity - bb.Count), bb);
        AppendBits(0, (8 - bb.Count % 8) % 8, bb);
        for (int padByte = 0xEC; bb.Count < capacity; padByte ^= 0xEC ^ 0x11) AppendBits(padByte, 8, bb);
        var dataCodewords = new byte[bb.Count / 8];
        for (int i = 0; i < bb.Count; i++) dataCodewords[i >> 3] |= (byte)(bb[i] << (7 - (i & 7)));
        return new QrCode(version, ecl, dataCodewords, mask);
    }

    QrCode(int version, EccLevel ecl, byte[] dataCodewords, int msk)
    {
        if (version < MinVersion || version > MaxVersion) throw new ArgumentOutOfRangeException(nameof(version));
        if (msk < -1 || msk > 7) throw new ArgumentOutOfRangeException(nameof(msk));
        Version = version;
        ErrorCorrectionLevel = ecl;
        Size = version * 4 + 17;
        modules = new bool[Size, Size];
        isFunction = new bool[Size, Size];
        DrawFunctionPatterns();
        byte[] allCodewords = AddEccAndInterleave(dataCodewords);
        DrawCodewords(allCodewords);
        if (msk == -1)
        {
            int minPenalty = int.MaxValue;
            for (int i = 0; i < 8; i++)
            {
                ApplyMask(i);
                DrawFormatBits(i);
                int penalty = GetPenaltyScore();
                if (penalty < minPenalty) { msk = i; minPenalty = penalty; }
                ApplyMask(i);
            }
        }
        if (msk < 0 || msk > 7) throw new InvalidOperationException("QR mask not chosen");
        Mask = msk;
        ApplyMask(msk);
        DrawFormatBits(msk);
        isFunction = new bool[0, 0];
    }

    public bool GetModule(int x, int y) => x >= 0 && x < Size && y >= 0 && y < Size && modules[y, x];

    static int GetBit(int x, int i) => (x >> i) & 1;

    static void AppendBits(int val, int len, List<int> bb)
    {
        if (len < 0 || len > 31 || (val >> len) != 0) throw new ArgumentOutOfRangeException(nameof(len));
        for (int i = len - 1; i >= 0; i--) bb.Add((val >> i) & 1);
    }

    void DrawFunctionPatterns()
    {
        for (int i = 0; i < Size; i++)
        {
            SetFunctionModule(6, i, i % 2 == 0);
            SetFunctionModule(i, 6, i % 2 == 0);
        }
        DrawFinderPattern(3, 3);
        DrawFinderPattern(Size - 4, 3);
        DrawFinderPattern(3, Size - 4);
        int[] alignPatPos = GetAlignmentPatternPositions();
        for (int i = 0; i < alignPatPos.Length; i++)
        {
            for (int j = 0; j < alignPatPos.Length; j++)
            {
                if (!(i == 0 && j == 0 || i == 0 && j == alignPatPos.Length - 1 || i == alignPatPos.Length - 1 && j == 0))
                    DrawAlignmentPattern(alignPatPos[i], alignPatPos[j]);
            }
        }
        DrawFormatBits(0);
        DrawVersion();
    }

    void DrawFormatBits(int mask)
    {
        int data = FormatBits(ErrorCorrectionLevel) << 3 | mask;
        int rem = data;
        for (int i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
        int bits = (data << 10 | rem) ^ 0x5412;
        for (int i = 0; i <= 5; i++) SetFunctionModule(8, i, GetBit(bits, i) != 0);
        SetFunctionModule(8, 7, GetBit(bits, 6) != 0);
        SetFunctionModule(8, 8, GetBit(bits, 7) != 0);
        SetFunctionModule(7, 8, GetBit(bits, 8) != 0);
        for (int i = 9; i < 15; i++) SetFunctionModule(14 - i, 8, GetBit(bits, i) != 0);
        for (int i = 0; i < 8; i++) SetFunctionModule(Size - 1 - i, 8, GetBit(bits, i) != 0);
        for (int i = 8; i < 15; i++) SetFunctionModule(8, Size - 15 + i, GetBit(bits, i) != 0);
        SetFunctionModule(8, Size - 8, true);
    }

    static int FormatBits(EccLevel ecl) => ecl switch
    {
        EccLevel.Low => 1,
        EccLevel.Medium => 0,
        EccLevel.Quartile => 3,
        _ => 2,
    };

    void DrawVersion()
    {
        if (Version < 7) return;
        int rem = Version;
        for (int i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >> 11) * 0x1F25);
        int bits = Version << 12 | rem;
        for (int i = 0; i < 18; i++)
        {
            bool color = GetBit(bits, i) != 0;
            int a = Size - 11 + i % 3;
            int b = i / 3;
            SetFunctionModule(a, b, color);
            SetFunctionModule(b, a, color);
        }
    }

    void DrawFinderPattern(int x, int y)
    {
        for (int dy = -4; dy <= 4; dy++)
        {
            for (int dx = -4; dx <= 4; dx++)
            {
                int dist = Math.Max(Math.Abs(dx), Math.Abs(dy));
                int xx = x + dx, yy = y + dy;
                if (0 <= xx && xx < Size && 0 <= yy && yy < Size) SetFunctionModule(xx, yy, dist != 2 && dist != 4);
            }
        }
    }

    void DrawAlignmentPattern(int x, int y)
    {
        for (int dy = -2; dy <= 2; dy++)
            for (int dx = -2; dx <= 2; dx++)
                SetFunctionModule(x + dx, y + dy, Math.Max(Math.Abs(dx), Math.Abs(dy)) != 1);
    }

    void SetFunctionModule(int x, int y, bool isDark)
    {
        modules[y, x] = isDark;
        isFunction[y, x] = true;
    }

    byte[] AddEccAndInterleave(byte[] data)
    {
        int ver = Version;
        int eclIndex = (int)ErrorCorrectionLevel;
        if (data.Length != GetNumDataCodewords(ver, ErrorCorrectionLevel)) throw new ArgumentException("Invalid data length");
        int numBlocks = NumErrorCorrectionBlocks[eclIndex][ver];
        int blockEccLen = EccCodewordsPerBlock[eclIndex][ver];
        int rawCodewords = GetNumRawDataModules(ver) / 8;
        int numShortBlocks = numBlocks - rawCodewords % numBlocks;
        int shortBlockLen = rawCodewords / numBlocks;
        var blocks = new List<byte[]>();
        byte[] rsDiv = ReedSolomonComputeDivisor(blockEccLen);
        for (int i = 0, k = 0; i < numBlocks; i++)
        {
            int datLen = shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1);
            var dat = new List<byte>();
            for (int j = 0; j < datLen; j++) dat.Add(data[k++]);
            byte[] ecc = ReedSolomonComputeRemainder(dat, rsDiv);
            if (i < numShortBlocks) dat.Add(0);
            dat.AddRange(ecc);
            blocks.Add(dat.ToArray());
        }
        var result = new List<byte>();
        for (int i = 0; i < blocks[0].Length; i++)
        {
            for (int j = 0; j < blocks.Count; j++)
                if (i != shortBlockLen - blockEccLen || j >= numShortBlocks) result.Add(blocks[j][i]);
        }
        if (result.Count != rawCodewords) throw new InvalidOperationException("QR codeword count mismatch");
        return result.ToArray();
    }

    void DrawCodewords(byte[] data)
    {
        if (data.Length != GetNumRawDataModules(Version) / 8) throw new ArgumentException("Invalid codeword count");
        int i = 0;
        for (int right = Size - 1; right >= 1; right -= 2)
        {
            if (right == 6) right = 5;
            for (int vert = 0; vert < Size; vert++)
            {
                for (int j = 0; j < 2; j++)
                {
                    int x = right - j;
                    bool upward = ((right + 1) & 2) == 0;
                    int y = upward ? Size - 1 - vert : vert;
                    if (!isFunction[y, x] && i < data.Length * 8)
                    {
                        modules[y, x] = GetBit(data[i >> 3], 7 - (i & 7)) != 0;
                        i++;
                    }
                }
            }
        }
        if (i != data.Length * 8) throw new InvalidOperationException("QR placement mismatch");
    }

    void ApplyMask(int mask)
    {
        if (mask < 0 || mask > 7) throw new ArgumentOutOfRangeException(nameof(mask));
        for (int y = 0; y < Size; y++)
        {
            for (int x = 0; x < Size; x++)
            {
                bool invert = mask switch
                {
                    0 => (x + y) % 2 == 0,
                    1 => y % 2 == 0,
                    2 => x % 3 == 0,
                    3 => (x + y) % 3 == 0,
                    4 => (x / 3 + y / 2) % 2 == 0,
                    5 => x * y % 2 + x * y % 3 == 0,
                    6 => (x * y % 2 + x * y % 3) % 2 == 0,
                    _ => ((x + y) % 2 + x * y % 3) % 2 == 0,
                };
                if (!isFunction[y, x] && invert) modules[y, x] = !modules[y, x];
            }
        }
    }

    int GetPenaltyScore()
    {
        int result = 0;
        for (int y = 0; y < Size; y++)
        {
            bool runColor = false;
            int runX = 0;
            int[] runHistory = new int[7];
            for (int x = 0; x < Size; x++)
            {
                if (modules[y, x] == runColor)
                {
                    runX++;
                    if (runX == 5) result += PenaltyN1;
                    else if (runX > 5) result++;
                }
                else
                {
                    FinderPenaltyAddHistory(runX, runHistory);
                    if (!runColor) result += FinderPenaltyCountPatterns(runHistory) * PenaltyN3;
                    runColor = modules[y, x];
                    runX = 1;
                }
            }
            result += FinderPenaltyTerminateAndCount(runColor, runX, runHistory) * PenaltyN3;
        }
        for (int x = 0; x < Size; x++)
        {
            bool runColor = false;
            int runY = 0;
            int[] runHistory = new int[7];
            for (int y = 0; y < Size; y++)
            {
                if (modules[y, x] == runColor)
                {
                    runY++;
                    if (runY == 5) result += PenaltyN1;
                    else if (runY > 5) result++;
                }
                else
                {
                    FinderPenaltyAddHistory(runY, runHistory);
                    if (!runColor) result += FinderPenaltyCountPatterns(runHistory) * PenaltyN3;
                    runColor = modules[y, x];
                    runY = 1;
                }
            }
            result += FinderPenaltyTerminateAndCount(runColor, runY, runHistory) * PenaltyN3;
        }
        for (int y = 0; y < Size - 1; y++)
        {
            for (int x = 0; x < Size - 1; x++)
            {
                bool color = modules[y, x];
                if (color == modules[y, x + 1] && color == modules[y + 1, x] && color == modules[y + 1, x + 1])
                    result += PenaltyN2;
            }
        }
        int dark = 0;
        for (int y = 0; y < Size; y++) for (int x = 0; x < Size; x++) if (modules[y, x]) dark++;
        int total = Size * Size;
        int k = (int)Math.Ceiling(Math.Abs(dark * 20 - total * 10) / (double)total) - 1;
        result += k * PenaltyN4;
        return result;
    }

    int[] GetAlignmentPatternPositions()
    {
        if (Version == 1) return Array.Empty<int>();
        int numAlign = Version / 7 + 2;
        int step = ((Version * 8 + numAlign * 3 + 5) / (numAlign * 4 - 4)) * 2;
        var result = new List<int> { 6 };
        for (int pos = Size - 7; result.Count < numAlign; pos -= step) result.Insert(1, pos);
        return result.ToArray();
    }

    static int GetNumRawDataModules(int ver)
    {
        int result = (16 * ver + 128) * ver + 64;
        if (ver >= 2)
        {
            int numAlign = ver / 7 + 2;
            result -= (25 * numAlign - 10) * numAlign - 55;
            if (ver >= 7) result -= 36;
        }
        return result;
    }

    static int GetNumDataCodewords(int ver, EccLevel ecl)
        => GetNumRawDataModules(ver) / 8 - EccCodewordsPerBlock[(int)ecl][ver] * NumErrorCorrectionBlocks[(int)ecl][ver];

    static byte[] ReedSolomonComputeDivisor(int degree)
    {
        if (degree < 1 || degree > 255) throw new ArgumentOutOfRangeException(nameof(degree));
        var result = new byte[degree];
        result[degree - 1] = 1;
        int root = 1;
        for (int i = 0; i < degree; i++)
        {
            for (int j = 0; j < result.Length; j++)
            {
                result[j] = (byte)ReedSolomonMultiply(result[j], root);
                if (j + 1 < result.Length) result[j] ^= result[j + 1];
            }
            root = ReedSolomonMultiply(root, 0x02);
        }
        return result;
    }

    static byte[] ReedSolomonComputeRemainder(List<byte> data, byte[] divisor)
    {
        var result = new byte[divisor.Length];
        foreach (byte b in data)
        {
            int factor = b ^ result[0];
            Array.Copy(result, 1, result, 0, result.Length - 1);
            result[result.Length - 1] = 0;
            for (int i = 0; i < divisor.Length; i++) result[i] ^= (byte)ReedSolomonMultiply(divisor[i], factor);
        }
        return result;
    }

    static int ReedSolomonMultiply(int x, int y)
    {
        int z = 0;
        for (int i = 7; i >= 0; i--)
        {
            z = (z << 1) ^ ((z >> 7) * 0x11D);
            z ^= ((y >> i) & 1) * x;
        }
        return z;
    }

    int FinderPenaltyCountPatterns(int[] runHistory)
    {
        int n = runHistory[1];
        bool core = n > 0 && runHistory[2] == n && runHistory[3] == n * 3 && runHistory[4] == n && runHistory[5] == n;
        return (core && runHistory[0] >= n * 4 && runHistory[6] >= n ? 1 : 0)
             + (core && runHistory[6] >= n * 4 && runHistory[0] >= n ? 1 : 0);
    }

    int FinderPenaltyTerminateAndCount(bool currentRunColor, int currentRunLength, int[] runHistory)
    {
        if (currentRunColor)
        {
            FinderPenaltyAddHistory(currentRunLength, runHistory);
            currentRunLength = 0;
        }
        currentRunLength += Size;
        FinderPenaltyAddHistory(currentRunLength, runHistory);
        return FinderPenaltyCountPatterns(runHistory);
    }

    void FinderPenaltyAddHistory(int currentRunLength, int[] runHistory)
    {
        if (runHistory[0] == 0) currentRunLength += Size;
        Array.Copy(runHistory, 0, runHistory, 1, runHistory.Length - 1);
        runHistory[0] = currentRunLength;
    }

    sealed class Segment
    {
        public int ModeBits { get; }
        public int NumChars { get; }
        public List<int> BitData { get; }

        public Segment(byte[] data)
        {
            ModeBits = 0x4; // BYTE mode
            NumChars = data.Length;
            BitData = new List<int>(data.Length * 8);
            foreach (byte b in data) AppendBits(b, 8, BitData);
        }

        public int NumCharCountBits(int ver) => (ver + 7) / 17 == 0 ? 8 : 16;

        public static int GetTotalBits(List<Segment> segs, int version)
        {
            int result = 0;
            foreach (var seg in segs)
            {
                int ccbits = seg.NumCharCountBits(version);
                if (seg.NumChars >= (1 << ccbits)) return int.MaxValue;
                result += 4 + ccbits + seg.BitData.Count;
            }
            return result;
        }
    }
}
