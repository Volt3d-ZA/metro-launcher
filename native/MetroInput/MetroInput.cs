// Metro Input: native controller remapping helper for Metro.
//
// Reads physical gamepads through SDL3 (Xbox, PlayStation DualSense /
// DualShock 4, Switch Pro, ...) independent of which window has focus,
// applies a per-game mapping profile and emits either a virtual Xbox 360
// controller (ViGEmBus) and/or keyboard & mouse input (SendInput).
//
// Protocol (stdin/stdout, one JSON object per line):
//   stdin  {"type":"configure","profile":{...},"profileId":"...","profileName":"..."}
//          {"type":"stop"}
//          {"type":"input","state":{...}}           (only with --simulate)
//   stdout {"type":"ready","sdl":true,"vigem":true,"simulate":false}
//          {"type":"status","profileId":"...","mapping":true,"virtual":true,"controller":"..."}
//          {"type":"controller","connected":true,"name":"...","vendor":5396,...}
//          {"type":"error","message":"..."}
//
// Build: build/build-metro-input.ps1 (csc, .NET Framework 4.8, x64)

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

namespace MetroInput
{
    public class ButtonBinding
    {
        public string mode { get; set; }
        public string value { get; set; }
    }

    public class StickKeys
    {
        public string up { get; set; }
        public string down { get; set; }
        public string left { get; set; }
        public string right { get; set; }
    }

    public class StickConfig
    {
        public string mode { get; set; }
        public double deadzone { get; set; }
        public double sensitivity { get; set; }
        public StickKeys keys { get; set; }
    }

    public class TriggerConfig
    {
        public string mode { get; set; }
        public string key { get; set; }
        public double threshold { get; set; }
    }

    public class ControllerProfile
    {
        public string id { get; set; }
        public string name { get; set; }
        public string virtualController { get; set; }
        public Dictionary<string, ButtonBinding> buttons { get; set; }
        public StickConfig leftStick { get; set; }
        public StickConfig rightStick { get; set; }
        public TriggerConfig leftTrigger { get; set; }
        public TriggerConfig rightTrigger { get; set; }
        public string shiftButton { get; set; }
        public Dictionary<string, ButtonBinding> shiftButtons { get; set; }

        public void Normalize()
        {
            if (string.IsNullOrEmpty(virtualController)) virtualController = "none";
            if (virtualController != "xbox360") virtualController = "none";
            if (buttons == null) buttons = new Dictionary<string, ButtonBinding>(StringComparer.OrdinalIgnoreCase);
            if (shiftButtons == null) shiftButtons = new Dictionary<string, ButtonBinding>(StringComparer.OrdinalIgnoreCase);
            if (string.IsNullOrEmpty(shiftButton)) shiftButton = "none";
            leftStick = NormalizeStick(leftStick);
            rightStick = NormalizeStick(rightStick);
            leftTrigger = NormalizeTrigger(leftTrigger);
            rightTrigger = NormalizeTrigger(rightTrigger);
        }

        private static StickConfig NormalizeStick(StickConfig stick)
        {
            if (stick == null) stick = new StickConfig();
            if (string.IsNullOrEmpty(stick.mode)) stick.mode = "none";
            if (stick.deadzone < 0) stick.deadzone = 0;
            if (stick.deadzone > 0.95) stick.deadzone = 0.95;
            if (stick.sensitivity <= 0) stick.sensitivity = 1.0;
            if (stick.sensitivity > 10) stick.sensitivity = 10;
            if (stick.keys == null) stick.keys = new StickKeys();
            return stick;
        }

        private static TriggerConfig NormalizeTrigger(TriggerConfig trigger)
        {
            if (trigger == null) trigger = new TriggerConfig();
            if (string.IsNullOrEmpty(trigger.mode)) trigger.mode = "none";
            if (trigger.threshold <= 0.05 || trigger.threshold > 0.95) trigger.threshold = 0.5;
            if (trigger.key == null) trigger.key = "";
            return trigger;
        }
    }

    public class InputState
    {
        public HashSet<string> Buttons = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        public double LeftX;
        public double LeftY;
        public double RightX;
        public double RightY;
        public double LeftTrigger;
        public double RightTrigger;
    }

    internal struct XUSB_REPORT
    {
        public ushort wButtons;
        public byte bLeftTrigger;
        public byte bRightTrigger;
        public short sThumbLX;
        public short sThumbLY;
        public short sThumbRX;
        public short sThumbRY;
    }

    internal static class Native
    {
        public const uint SDL_INIT_GAMEPAD = 0x00002000;

        [DllImport("SDL3.dll", CallingConvention = CallingConvention.Cdecl)]
        [return: MarshalAs(UnmanagedType.I1)]
        public static extern bool SDL_Init(uint flags);

        [DllImport("SDL3.dll", CallingConvention = CallingConvention.Cdecl)]
        public static extern void SDL_Quit();

        [DllImport("SDL3.dll", CallingConvention = CallingConvention.Cdecl)]
        public static extern void SDL_PumpEvents();

        [DllImport("SDL3.dll", CallingConvention = CallingConvention.Cdecl)]
        public static extern void SDL_UpdateJoysticks();

        [DllImport("SDL3.dll", CallingConvention = CallingConvention.Cdecl)]
        public static extern void SDL_UpdateGamepads();

        [DllImport("SDL3.dll", CallingConvention = CallingConvention.Cdecl)]
        public static extern IntPtr SDL_GetJoysticks(out int count);

        [DllImport("SDL3.dll", CallingConvention = CallingConvention.Cdecl)]
        public static extern void SDL_free(IntPtr mem);

        [DllImport("SDL3.dll", CallingConvention = CallingConvention.Cdecl)]
        [return: MarshalAs(UnmanagedType.I1)]
        public static extern bool SDL_IsGamepad(int instanceId);

        [DllImport("SDL3.dll", CallingConvention = CallingConvention.Cdecl)]
        public static extern IntPtr SDL_OpenGamepad(int instanceId);

        [DllImport("SDL3.dll", CallingConvention = CallingConvention.Cdecl)]
        public static extern void SDL_CloseGamepad(IntPtr gamepad);

        [DllImport("SDL3.dll", CallingConvention = CallingConvention.Cdecl)]
        [return: MarshalAs(UnmanagedType.I1)]
        public static extern bool SDL_GamepadConnected(IntPtr gamepad);

        [DllImport("SDL3.dll", CallingConvention = CallingConvention.Cdecl)]
        public static extern IntPtr SDL_GetGamepadName(IntPtr gamepad);

        [DllImport("SDL3.dll", CallingConvention = CallingConvention.Cdecl)]
        public static extern IntPtr SDL_GetGamepadJoystick(IntPtr gamepad);

        [DllImport("SDL3.dll", CallingConvention = CallingConvention.Cdecl)]
        public static extern IntPtr SDL_GetJoystickPath(IntPtr joystick);

        [DllImport("SDL3.dll", CallingConvention = CallingConvention.Cdecl)]
        public static extern ushort SDL_GetGamepadVendor(IntPtr gamepad);

        [DllImport("SDL3.dll", CallingConvention = CallingConvention.Cdecl)]
        public static extern ushort SDL_GetGamepadProduct(IntPtr gamepad);

        [DllImport("SDL3.dll", CallingConvention = CallingConvention.Cdecl)]
        [return: MarshalAs(UnmanagedType.I1)]
        public static extern bool SDL_GetGamepadButton(IntPtr gamepad, int button);

        [DllImport("SDL3.dll", CallingConvention = CallingConvention.Cdecl)]
        public static extern short SDL_GetGamepadAxis(IntPtr gamepad, int axis);

        [DllImport("SDL3.dll", CallingConvention = CallingConvention.Cdecl)]
        public static extern IntPtr SDL_GetError();

        [DllImport("ViGEmClient.dll", CallingConvention = CallingConvention.Cdecl)]
        public static extern IntPtr vigem_alloc();

        [DllImport("ViGEmClient.dll", CallingConvention = CallingConvention.Cdecl)]
        public static extern void vigem_free(IntPtr client);

        [DllImport("ViGEmClient.dll", CallingConvention = CallingConvention.Cdecl)]
        public static extern uint vigem_connect(IntPtr client);

        [DllImport("ViGEmClient.dll", CallingConvention = CallingConvention.Cdecl)]
        public static extern void vigem_disconnect(IntPtr client);

        [DllImport("ViGEmClient.dll", CallingConvention = CallingConvention.Cdecl)]
        public static extern IntPtr vigem_target_x360_alloc();

        [DllImport("ViGEmClient.dll", CallingConvention = CallingConvention.Cdecl)]
        public static extern void vigem_target_free(IntPtr target);

        [DllImport("ViGEmClient.dll", CallingConvention = CallingConvention.Cdecl)]
        public static extern uint vigem_target_add(IntPtr client, IntPtr target);

        [DllImport("ViGEmClient.dll", CallingConvention = CallingConvention.Cdecl)]
        public static extern uint vigem_target_remove(IntPtr client, IntPtr target);

        [DllImport("ViGEmClient.dll", CallingConvention = CallingConvention.Cdecl)]
        public static extern uint vigem_target_x360_update(IntPtr client, IntPtr target, XUSB_REPORT report);

        [DllImport("ViGEmClient.dll", CallingConvention = CallingConvention.Cdecl)]
        public static extern uint vigem_target_x360_get_user_index(IntPtr client, IntPtr target, out uint userIndex);

        [StructLayout(LayoutKind.Sequential)]
        public struct INPUT
        {
            public uint type;
            public INPUTUNION U;
        }

        [StructLayout(LayoutKind.Explicit)]
        public struct INPUTUNION
        {
            [FieldOffset(0)] public MOUSEINPUT mi;
            [FieldOffset(0)] public KEYBDINPUT ki;
            [FieldOffset(0)] public HARDWAREINPUT hi;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct MOUSEINPUT
        {
            public int dx;
            public int dy;
            public uint mouseData;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct KEYBDINPUT
        {
            public ushort wVk;
            public ushort wScan;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct HARDWAREINPUT
        {
            public uint uMsg;
            public ushort wParamL;
            public ushort wParamH;
        }

        [DllImport("user32.dll", SetLastError = true)]
        public static extern uint SendInput(uint nInputs, ref INPUT pInputs, int cbSize);

        [DllImport("user32.dll")]
        public static extern uint MapVirtualKey(uint uCode, uint uMapType);
    }

    internal class KeyDef
    {
        public byte Vk;
        public ushort Scan;
        public bool Extended;
    }

    internal static class KeyCatalog
    {
        private static readonly HashSet<string> ExtendedNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "UP", "DOWN", "LEFT", "RIGHT", "INSERT", "DELETE", "HOME", "END", "PAGEUP", "PAGEDOWN",
            "NUMENTER", "NUMDIVIDE", "PRINTSCREEN", "NUMLOCK", "RCTRL", "RALT",
        };
        private static readonly Dictionary<string, KeyDef> Keys = Build();

        private static Dictionary<string, KeyDef> Build()
        {
            var map = new Dictionary<string, KeyDef>(StringComparer.OrdinalIgnoreCase);
            for (char c = 'A'; c <= 'Z'; c++) AddVk(map, c.ToString(), (byte)c);
            for (char c = '0'; c <= '9'; c++) AddVk(map, c.ToString(), (byte)c);
            AddVk(map, "SPACE", 0x20);
            AddVk(map, "ENTER", 0x0D);
            AddVk(map, "ESC", 0x1B);
            AddVk(map, "TAB", 0x09);
            AddVk(map, "BACKSPACE", 0x08);
            AddVk(map, "SHIFT", 0xA0);
            AddVk(map, "CTRL", 0xA2);
            AddVk(map, "ALT", 0xA4);
            AddVk(map, "RCTRL", 0xA3);
            AddVk(map, "RALT", 0xA5);
            AddVk(map, "CAPSLOCK", 0x14);
            AddVk(map, "UP", 0x26);
            AddVk(map, "DOWN", 0x28);
            AddVk(map, "LEFT", 0x25);
            AddVk(map, "RIGHT", 0x27);
            AddVk(map, "INSERT", 0x2D);
            AddVk(map, "DELETE", 0x2E);
            AddVk(map, "HOME", 0x24);
            AddVk(map, "END", 0x23);
            AddVk(map, "PAGEUP", 0x21);
            AddVk(map, "PAGEDOWN", 0x22);
            AddVk(map, "TILDE", 0xC0);
            AddVk(map, "MINUS", 0xBD);
            AddVk(map, "EQUALS", 0xBB);
            AddVk(map, "LBRACKET", 0xDB);
            AddVk(map, "RBRACKET", 0xDD);
            AddVk(map, "BACKSLASH", 0xDC);
            AddVk(map, "SEMICOLON", 0xBA);
            AddVk(map, "APOSTROPHE", 0xDE);
            AddVk(map, "COMMA", 0xBC);
            AddVk(map, "PERIOD", 0xBE);
            AddVk(map, "SLASH", 0xBF);
            AddVk(map, "PRINTSCREEN", 0x2C);
            AddVk(map, "PAUSE", 0x13);
            AddVk(map, "SCROLLLOCK", 0x91);
            AddVk(map, "NUMLOCK", 0x90);
            for (int i = 1; i <= 12; i++) AddVk(map, "F" + i, (byte)(0x6F + i));
            for (int i = 0; i <= 9; i++) AddVk(map, "NUM" + i, (byte)(0x60 + i));
            AddVk(map, "NUMPLUS", 0x6B);
            AddVk(map, "NUMMINUS", 0x6D);
            AddVk(map, "NUMMULTIPLY", 0x6A);
            AddVk(map, "NUMDIVIDE", 0x6F);
            AddVk(map, "NUMDECIMAL", 0x6E);
            AddVk(map, "NUMENTER", 0x0D);
            AddVk(map, "LBRACE", 0xDB);
            AddVk(map, "RBRACE", 0xDD);
            return map;
        }

        private static void AddVk(Dictionary<string, KeyDef> map, string name, byte vk)
        {
            var def = new KeyDef();
            def.Vk = vk;
            def.Scan = (ushort)(Native.MapVirtualKey(vk, 0) & 0xFF);
            def.Extended = ExtendedNames.Contains(name) || vk == 0x2D || vk == 0x2E;
            map[name] = def;
        }

        public static string LookupName(string name)
        {
            if (string.IsNullOrEmpty(name)) return null;
            KeyDef def;
            return Keys.TryGetValue(name.Trim(), out def) ? name.Trim().ToUpperInvariant() : null;
        }

        public static KeyDef Get(string name)
        {
            KeyDef def;
            if (!string.IsNullOrEmpty(name) && Keys.TryGetValue(name.Trim(), out def)) return def;
            return null;
        }
    }

    internal static class Out
    {
        private static readonly object Gate = new object();
        private static readonly JavaScriptSerializer Serializer = new JavaScriptSerializer();

        public static void Emit(object payload)
        {
            try
            {
                string line = Serializer.Serialize(payload);
                lock (Gate)
                {
                    Console.Out.WriteLine(line);
                    Console.Out.Flush();
                }
            }
            catch
            {
                /* stdout failures must never crash the helper */
            }
        }

        public static void Error(string message)
        {
            Emit(new Dictionary<string, object> { { "type", "error" }, { "message", message } });
        }

        public static void Log(string message)
        {
            Emit(new Dictionary<string, object> { { "type", "log" }, { "message", message } });
        }
    }

    internal static class Injector
    {
        private const uint INPUT_MOUSE = 0;
        private const uint INPUT_KEYBOARD = 1;
        private const uint KEYEVENTF_KEYUP = 0x0002;
        private const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
        private const uint KEYEVENTF_UNICODE = 0x0004;
        private const uint KEYEVENTF_SCANCODE = 0x0008;
        private const uint MOUSEEVENTF_MOVE = 0x0001;
        private const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
        private const uint MOUSEEVENTF_LEFTUP = 0x0004;
        private const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
        private const uint MOUSEEVENTF_RIGHTUP = 0x0010;
        private const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
        private const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
        private const uint MOUSEEVENTF_XDOWN = 0x0080;
        private const uint MOUSEEVENTF_XUP = 0x0100;
        private const uint MOUSEEVENTF_WHEEL = 0x0800;
        private const uint XBUTTON1 = 0x0001;
        private const uint XBUTTON2 = 0x0002;
        private static DateTime lastFailureLog = DateTime.MinValue;

        private static void Send(ref Native.INPUT input, string what)
        {
            if (input.type == INPUT_KEYBOARD)
            {
                input.U.ki.dwExtraInfo = IntPtr.Zero;
            }
            uint sent = Native.SendInput(1, ref input, Marshal.SizeOf(typeof(Native.INPUT)));
            if (sent == 0 && (DateTime.UtcNow - lastFailureLog).TotalSeconds > 2)
            {
                lastFailureLog = DateTime.UtcNow;
                Out.Error("SendInput failed for " + what + " (inputSize=" + Marshal.SizeOf(typeof(Native.INPUT)) + ", win32=" + Marshal.GetLastWin32Error() + ")");
            }
        }

        public static void Key(string name, bool down)
        {
            KeyDef def = KeyCatalog.Get(name);
            if (def == null) return;
            var input = new Native.INPUT();
            input.type = INPUT_KEYBOARD;
            input.U.ki.wVk = 0;
            input.U.ki.wScan = def.Scan;
            input.U.ki.dwFlags = KEYEVENTF_SCANCODE | (down ? 0u : KEYEVENTF_KEYUP);
            if (def.Extended) input.U.ki.dwFlags |= KEYEVENTF_EXTENDEDKEY;
            Send(ref input, "key " + name + (down ? " down" : " up"));
        }

        public static void Text(string text)
        {
            if (string.IsNullOrEmpty(text)) return;
            foreach (char ch in text)
            {
                if (ch == '\r') continue;
                if (ch == '\n')
                {
                    Key("ENTER", true);
                    Key("ENTER", false);
                    continue;
                }
                var down = new Native.INPUT();
                down.type = INPUT_KEYBOARD;
                down.U.ki.wVk = 0;
                down.U.ki.wScan = (ushort)ch;
                down.U.ki.dwFlags = KEYEVENTF_UNICODE;
                Send(ref down, "unicode char");
                var up = new Native.INPUT();
                up.type = INPUT_KEYBOARD;
                up.U.ki.wVk = 0;
                up.U.ki.wScan = (ushort)ch;
                up.U.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
                Send(ref up, "unicode char up");
            }
        }

        public static void MouseButton(string name, bool down)
        {
            string value = (name ?? "").Trim().ToLowerInvariant();
            var input = new Native.INPUT();
            input.type = INPUT_MOUSE;
            if (value == "left") input.U.mi.dwFlags = down ? MOUSEEVENTF_LEFTDOWN : MOUSEEVENTF_LEFTUP;
            else if (value == "right") input.U.mi.dwFlags = down ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_RIGHTUP;
            else if (value == "middle") input.U.mi.dwFlags = down ? MOUSEEVENTF_MIDDLEDOWN : MOUSEEVENTF_MIDDLEUP;
            else if (value == "back")
            {
                input.U.mi.dwFlags = down ? MOUSEEVENTF_XDOWN : MOUSEEVENTF_XUP;
                input.U.mi.mouseData = XBUTTON1;
            }
            else if (value == "forward")
            {
                input.U.mi.dwFlags = down ? MOUSEEVENTF_XDOWN : MOUSEEVENTF_XUP;
                input.U.mi.mouseData = XBUTTON2;
            }
            else return;
            Send(ref input, "mouse button " + value + (down ? " down" : " up"));
        }

        public static void Wheel(int delta)
        {
            var input = new Native.INPUT();
            input.type = INPUT_MOUSE;
            input.U.mi.dwFlags = MOUSEEVENTF_WHEEL;
            input.U.mi.mouseData = unchecked((uint)delta);
            Send(ref input, "mouse wheel");
        }

        public static void MouseMove(int dx, int dy)
        {
            if (dx == 0 && dy == 0) return;
            var input = new Native.INPUT();
            input.type = INPUT_MOUSE;
            input.U.mi.dx = dx;
            input.U.mi.dy = dy;
            input.U.mi.dwFlags = MOUSEEVENTF_MOVE;
            Send(ref input, "mouse move");
        }
    }

    internal class Mapper
    {
        private const ushort PAD_DPAD_UP = 0x0001;
        private const ushort PAD_DPAD_DOWN = 0x0002;
        private const ushort PAD_DPAD_LEFT = 0x0004;
        private const ushort PAD_DPAD_RIGHT = 0x0008;
        private const ushort PAD_START = 0x0010;
        private const ushort PAD_BACK = 0x0020;
        private const ushort PAD_LEFT_THUMB = 0x0040;
        private const ushort PAD_RIGHT_THUMB = 0x0080;
        private const ushort PAD_LEFT_SHOULDER = 0x0100;
        private const ushort PAD_RIGHT_SHOULDER = 0x0200;
        private const ushort PAD_GUIDE = 0x0400;
        private const ushort PAD_A = 0x1000;
        private const ushort PAD_B = 0x2000;
        private const ushort PAD_X = 0x4000;
        private const ushort PAD_Y = 0x8000;

        public static readonly string[] PhysicalButtons = new[]
        {
            "A", "B", "X", "Y", "LB", "RB", "Back", "Start", "L3", "R3",
            "Up", "Down", "Left", "Right", "Guide", "Share", "Touchpad",
        };

        private static readonly Dictionary<string, ushort> PadFlags = BuildPadFlags();
        private static readonly HashSet<string> MouseButtons = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "left", "right", "middle", "back", "forward",
        };

        private ControllerProfile profile;
        private readonly Dictionary<string, bool> lastButtons = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
        private readonly HashSet<string> heldKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        private readonly HashSet<string> heldMouse = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        private XUSB_REPORT lastReport;
        private bool hasLastReport;
        private double dxAcc;
        private double dyAcc;

        public ControllerProfile Profile { get { return profile; } }

        private static Dictionary<string, ushort> BuildPadFlags()
        {
            var flags = new Dictionary<string, ushort>(StringComparer.OrdinalIgnoreCase);
            flags["A"] = PAD_A; flags["B"] = PAD_B; flags["X"] = PAD_X; flags["Y"] = PAD_Y;
            flags["LB"] = PAD_LEFT_SHOULDER; flags["RB"] = PAD_RIGHT_SHOULDER;
            flags["Back"] = PAD_BACK; flags["Start"] = PAD_START;
            flags["L3"] = PAD_LEFT_THUMB; flags["R3"] = PAD_RIGHT_THUMB;
            flags["Up"] = PAD_DPAD_UP; flags["Down"] = PAD_DPAD_DOWN;
            flags["Left"] = PAD_DPAD_LEFT; flags["Right"] = PAD_DPAD_RIGHT;
            flags["Guide"] = PAD_GUIDE;
            return flags;
        }

        public void Reset()
        {
            ReleaseOutputs();
            lastButtons.Clear();
            dxAcc = 0;
            dyAcc = 0;
        }

        public void SetProfile(ControllerProfile next)
        {
            profile = next;
            if (profile != null) profile.Normalize();
            lastButtons.Clear();
            dxAcc = 0;
            dyAcc = 0;
        }

        public void ReleaseOutputs()
        {
            foreach (string key in new List<string>(heldKeys))
            {
                Injector.Key(key, false);
            }
            heldKeys.Clear();
            foreach (string button in new List<string>(heldMouse))
            {
                Injector.MouseButton(button, false);
            }
            heldMouse.Clear();
            dxAcc = 0;
            dyAcc = 0;
            if (hasLastReport)
            {
                var neutral = new XUSB_REPORT();
                if (OutputBridge.VirtualActive) OutputBridge.UpdateVirtual(neutral);
                lastReport = neutral;
                hasLastReport = false;
            }
        }

        public void Tick(InputState state, bool hasInput, double dtSeconds)
        {
            if (profile == null || !hasInput || state == null)
            {
                ReleaseOutputs();
                return;
            }
            var report = new XUSB_REPORT();
            var desiredKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var desiredMouse = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            bool shift = false;
            if (!string.IsNullOrEmpty(profile.shiftButton) && !string.Equals(profile.shiftButton, "none", StringComparison.OrdinalIgnoreCase))
            {
                shift = state.Buttons.Contains(profile.shiftButton);
            }

            foreach (string phys in PhysicalButtons)
            {
                bool pressed = state.Buttons.Contains(phys);
                bool was = lastButtons.ContainsKey(phys) && lastButtons[phys];
                ButtonBinding binding = ResolveButtonBinding(phys, shift);
                if (pressed && binding != null && !string.IsNullOrEmpty(binding.mode))
                {
                    string mode = binding.mode.ToLowerInvariant();
                    string value = binding.value ?? "";
                    if (mode == "pad")
                    {
                        ushort flag;
                        if (PadFlags.TryGetValue(value, out flag)) report.wButtons |= flag;
                    }
                    else if (mode == "key")
                    {
                        string name = KeyCatalog.LookupName(value);
                        if (name != null) desiredKeys.Add(name);
                    }
                    else if (mode == "mouse")
                    {
                        string lower = value.Trim().ToLowerInvariant();
                        if (lower == "wheelup")
                        {
                            if (!was) Injector.Wheel(120);
                        }
                        else if (lower == "wheeldown")
                        {
                            if (!was) Injector.Wheel(-120);
                        }
                        else if (MouseButtons.Contains(lower))
                        {
                            desiredMouse.Add(lower);
                        }
                    }
                }
                lastButtons[phys] = pressed;
            }

            ApplyStick(profile.leftStick, state.LeftX, state.LeftY, true, ref report, desiredKeys, dtSeconds);
            ApplyStick(profile.rightStick, state.RightX, state.RightY, false, ref report, desiredKeys, dtSeconds);
            ApplyTrigger(profile.leftTrigger, state.LeftTrigger, true, ref report, desiredKeys, desiredMouse);
            ApplyTrigger(profile.rightTrigger, state.RightTrigger, false, ref report, desiredKeys, desiredMouse);

            ApplyKeyChanges(desiredKeys);
            ApplyMouseChanges(desiredMouse);

            int moveX = (int)dxAcc;
            int moveY = (int)dyAcc;
            dxAcc -= moveX;
            dyAcc -= moveY;
            if (moveX != 0 || moveY != 0) Injector.MouseMove(moveX, moveY);

            if (OutputBridge.VirtualActive)
            {
                if (!hasLastReport || !SameReport(report, lastReport))
                {
                    OutputBridge.UpdateVirtual(report);
                    lastReport = report;
                    hasLastReport = true;
                }
            }
        }

        private ButtonBinding ResolveButtonBinding(string phys, bool shift)
        {
            if (profile == null) return null;
            if (shift && profile.shiftButtons != null)
            {
                ButtonBinding shifted;
                if (profile.shiftButtons.TryGetValue(phys, out shifted)) return shifted;
            }
            ButtonBinding binding;
            return profile.buttons != null && profile.buttons.TryGetValue(phys, out binding) ? binding : null;
        }

        private void ApplyStick(StickConfig stick, double x, double y, bool isLeft, ref XUSB_REPORT report, HashSet<string> desiredKeys, double dtSeconds)
        {
            if (stick == null || string.IsNullOrEmpty(stick.mode)) return;
            string mode = stick.mode.ToLowerInvariant();
            double deadzone = Math.Max(0, Math.Min(0.95, stick.deadzone));
            double mag = Math.Sqrt(x * x + y * y);
            if (mode == "keys")
            {
                double threshold = Math.Max(0.45, deadzone);
                if (y <= -threshold) AddKey(desiredKeys, stick.keys != null ? stick.keys.up : null);
                if (y >= threshold) AddKey(desiredKeys, stick.keys != null ? stick.keys.down : null);
                if (x <= -threshold) AddKey(desiredKeys, stick.keys != null ? stick.keys.left : null);
                if (x >= threshold) AddKey(desiredKeys, stick.keys != null ? stick.keys.right : null);
                return;
            }
            if (mag <= deadzone || mag <= 0.0001) return;
            double scaled = Math.Min(1.0, (mag - deadzone) / (1.0 - deadzone));
            double ux = x / mag;
            double uy = y / mag;
            double rx = ux * scaled;
            double ry = uy * scaled;
            if (mode == "pad")
            {
                short sx = (short)Math.Round(Math.Max(-1, Math.Min(1, rx)) * 32767.0);
                short sy = (short)Math.Round(Math.Max(-1, Math.Min(1, -ry)) * 32767.0);
                if (isLeft)
                {
                    report.sThumbLX = sx;
                    report.sThumbLY = sy;
                }
                else
                {
                    report.sThumbRX = sx;
                    report.sThumbRY = sy;
                }
            }
            else if (mode == "mouse")
            {
                // Quadratic response for fine aim control; SDL Y positive is down, matching mouse dy.
                double curveX = rx * Math.Abs(rx);
                double curveY = ry * Math.Abs(ry);
                double sens = Math.Max(0.05, Math.Min(10, stick.sensitivity <= 0 ? 1 : stick.sensitivity));
                double baseSpeed = 1000.0;
                dxAcc += curveX * sens * baseSpeed * dtSeconds;
                dyAcc += curveY * sens * baseSpeed * dtSeconds;
            }
        }

        private void ApplyTrigger(TriggerConfig trigger, double amount, bool isLeft, ref XUSB_REPORT report, HashSet<string> desiredKeys, HashSet<string> desiredMouse)
        {
            if (trigger == null || string.IsNullOrEmpty(trigger.mode)) return;
            string mode = trigger.mode.ToLowerInvariant();
            double norm = Math.Max(0, Math.Min(1, amount));
            double threshold = trigger.threshold <= 0.05 || trigger.threshold > 0.95 ? 0.5 : trigger.threshold;
            if (mode == "pad")
            {
                byte value = (byte)Math.Round(norm * 255.0);
                if (isLeft) report.bLeftTrigger = value;
                else report.bRightTrigger = value;
            }
            else if (norm >= threshold)
            {
                if (mode == "key") AddKey(desiredKeys, trigger.key);
                else if (mode == "mouseleft") desiredMouse.Add("left");
                else if (mode == "mouseright") desiredMouse.Add("right");
            }
        }

        private static void AddKey(HashSet<string> keys, string value)
        {
            string name = KeyCatalog.LookupName(value);
            if (name != null) keys.Add(name);
        }

        private void ApplyKeyChanges(HashSet<string> desired)
        {
            var toRelease = new List<string>();
            foreach (string key in heldKeys)
            {
                if (!desired.Contains(key)) toRelease.Add(key);
            }
            foreach (string key in toRelease)
            {
                Injector.Key(key, false);
                heldKeys.Remove(key);
            }
            foreach (string key in desired)
            {
                if (!heldKeys.Contains(key))
                {
                    Injector.Key(key, true);
                    heldKeys.Add(key);
                }
            }
        }

        private void ApplyMouseChanges(HashSet<string> desired)
        {
            var toRelease = new List<string>();
            foreach (string button in heldMouse)
            {
                if (!desired.Contains(button)) toRelease.Add(button);
            }
            foreach (string button in toRelease)
            {
                Injector.MouseButton(button, false);
                heldMouse.Remove(button);
            }
            foreach (string button in desired)
            {
                if (!heldMouse.Contains(button))
                {
                    Injector.MouseButton(button, true);
                    heldMouse.Add(button);
                }
            }
        }

        private static bool SameReport(XUSB_REPORT a, XUSB_REPORT b)
        {
            return a.wButtons == b.wButtons && a.bLeftTrigger == b.bLeftTrigger && a.bRightTrigger == b.bRightTrigger &&
                   a.sThumbLX == b.sThumbLX && a.sThumbLY == b.sThumbLY && a.sThumbRX == b.sThumbRX && a.sThumbRY == b.sThumbRY;
        }
    }

    internal static class OutputBridge
    {
        private const uint VIGEM_NONE = 0x20000000;
        private static IntPtr client = IntPtr.Zero;
        private static IntPtr target = IntPtr.Zero;
        private static DateTime lastConnectAttempt = DateTime.MinValue;
        private static bool connectFailedLogged = false;

        public static uint VirtualUserIndex = uint.MaxValue;

        public static bool VirtualActive { get { return target != IntPtr.Zero; } }
        public static bool DriverConnected { get { return client != IntPtr.Zero; } }

        public static bool EnsureVirtual(bool simulate)
        {
            if (target != IntPtr.Zero) return true;
            if (client == IntPtr.Zero)
            {
                if ((DateTime.UtcNow - lastConnectAttempt).TotalSeconds < 3) return false;
                lastConnectAttempt = DateTime.UtcNow;
                IntPtr candidate = Native.vigem_alloc();
                if (candidate == IntPtr.Zero)
                {
                    if (!connectFailedLogged) Out.Error("ViGEmBus client could not be allocated.");
                    connectFailedLogged = true;
                    return false;
                }
                uint err = Native.vigem_connect(candidate);
                if (err != VIGEM_NONE)
                {
                    if (!connectFailedLogged)
                    {
                        Out.Error("ViGEmBus driver is not available (0x" + err.ToString("x8") + "). Install ViGEmBus to use the virtual controller.");
                    }
                    connectFailedLogged = true;
                    Native.vigem_free(candidate);
                    return false;
                }
                client = candidate;
                connectFailedLogged = false;
            }
            bool added = false;
            IntPtr newTarget = Native.vigem_target_x360_alloc();
            if (newTarget != IntPtr.Zero)
            {
                uint err = Native.vigem_target_add(client, newTarget);
                if (err == VIGEM_NONE)
                {
                    target = newTarget;
                    added = true;
                }
                else
                {
                    Out.Error("ViGEmBus could not attach the virtual Xbox controller (0x" + err.ToString("x8") + ").");
                    Native.vigem_target_free(newTarget);
                }
            }
            if (added)
            {
                var neutral = new XUSB_REPORT();
                Native.vigem_target_x360_update(client, target, neutral);
                // Wait for Windows to assign the virtual pad an XInput user
                // index before Metro launches the game. FromSoftware titles
                // (Elden Ring, Sekiro, Dark Souls) only look for XInput pads
                // during startup and ignore pads that enumerate too late.
                uint assigned = uint.MaxValue;
                DateTime slotDeadline = DateTime.UtcNow.AddMilliseconds(2500);
                while (DateTime.UtcNow < slotDeadline)
                {
                    uint slot = uint.MaxValue;
                    uint slotError = Native.vigem_target_x360_get_user_index(client, target, out slot);
                    if (slotError == VIGEM_NONE && slot < 4)
                    {
                        assigned = slot;
                        break;
                    }
                    Thread.Sleep(20);
                }
                VirtualUserIndex = assigned;
                if (assigned == 0)
                {
                    Out.Log("ViGEmBus virtual Xbox 360 controller ready at XInput slot 0.");
                }
                else if (assigned < 4)
                {
                    Out.Log("ViGEmBus virtual Xbox 360 controller is at XInput slot " + assigned + " (slot 0 is occupied; FromSoftware games may ignore slot " + assigned + ").");
                }
                else
                {
                    Out.Log("ViGEmBus virtual Xbox 360 controller did not report an XInput slot within 2.5 s.");
                }
                // Let the XInput slot settle before the game process starts.
                Thread.Sleep(120);
            }
            return added;
        }

        public static void RemoveVirtual()
        {
            if (client != IntPtr.Zero && target != IntPtr.Zero)
            {
                var neutral = new XUSB_REPORT();
                Native.vigem_target_x360_update(client, target, neutral);
                Native.vigem_target_remove(client, target);
            }
            if (target != IntPtr.Zero)
            {
                Native.vigem_target_free(target);
                target = IntPtr.Zero;
            }
            VirtualUserIndex = uint.MaxValue;
        }

        public static void UpdateVirtual(XUSB_REPORT report)
        {
            if (client != IntPtr.Zero && target != IntPtr.Zero)
            {
                Native.vigem_target_x360_update(client, target, report);
            }
        }

        public static void Shutdown()
        {
            RemoveVirtual();
            if (client != IntPtr.Zero)
            {
                Native.vigem_disconnect(client);
                Native.vigem_free(client);
                client = IntPtr.Zero;
            }
        }
    }

    internal class PadInfo
    {
        public int Id;
        public IntPtr Handle;
        public string Name;
        public ushort Vendor;
        public ushort Product;
        public string Path;
    }

    // Window focusing, foreground inspection and clean window closing for the
    // Metro floating keyboard's key-helper mode.
    internal static class DesktopKeys
    {
        [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hWnd);
        [DllImport("user32.dll")] private static extern bool BringWindowToTop(IntPtr hWnd);
        [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
        [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hWnd);
        [DllImport("user32.dll")] private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
        [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
        [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hWnd);
        [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
        [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);
        [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
        [StructLayout(LayoutKind.Sequential)]
        private struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
        private const uint GW_OWNER = 4;
        [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
        [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
        private const uint WM_CLOSE = 0x0010;
        private const int SW_RESTORE = 9;

        public static IntPtr Foreground()
        {
            return GetForegroundWindow();
        }

        public static uint PidOf(IntPtr hWnd)
        {
            uint pid = 0;
            if (hWnd != IntPtr.Zero) GetWindowThreadProcessId(hWnd, out pid);
            return pid;
        }

        public static string TitleOf(IntPtr hWnd)
        {
            if (hWnd == IntPtr.Zero) return "";
            try
            {
                var sb = new StringBuilder(512);
                GetWindowText(hWnd, sb, sb.Capacity);
                return sb.ToString();
            }
            catch
            {
                return "";
            }
        }

        public static bool IsForeground(IntPtr hWnd)
        {
            return hWnd != IntPtr.Zero && GetForegroundWindow() == hWnd;
        }

        public static bool Focus(IntPtr hWnd)
        {
            if (hWnd == IntPtr.Zero) return false;
            try
            {
                if (IsIconic(hWnd)) ShowWindow(hWnd, SW_RESTORE);
                if (IsForeground(hWnd)) return true;
                IntPtr fg = GetForegroundWindow();
                uint fgPid;
                uint fgThread = fg == IntPtr.Zero ? 0 : GetWindowThreadProcessId(fg, out fgPid);
                uint curThread = GetCurrentThreadId();
                bool attached = fgThread != 0 && fgThread != curThread && AttachThreadInput(curThread, fgThread, true);
                try
                {
                    BringWindowToTop(hWnd);
                    SetForegroundWindow(hWnd);
                }
                finally
                {
                    if (attached) AttachThreadInput(curThread, fgThread, false);
                }
                return IsForeground(hWnd);
            }
            catch
            {
                return false;
            }
        }

        public static bool FocusAndWait(IntPtr hWnd, int attempts)
        {
            if (hWnd == IntPtr.Zero) return false;
            for (int attempt = 0; attempt < Math.Max(1, attempts); attempt++)
            {
                Focus(hWnd);
                for (int wait = 0; wait < 12; wait++)
                {
                    if (IsForeground(hWnd)) return true;
                    Thread.Sleep(25);
                }
            }
            return IsForeground(hWnd);
        }

        public static IntPtr FindMainWindowForPid(uint pid)
        {
            IntPtr found = IntPtr.Zero;
            if (pid == 0) return found;
            try
            {
                long bestArea = 0;
                EnumWindows((hWnd, lParam) =>
                {
                    uint wpid;
                    GetWindowThreadProcessId(hWnd, out wpid);
                    if (wpid != pid || !IsWindowVisible(hWnd)) return true;
                    if (GetWindow(hWnd, GW_OWNER) != IntPtr.Zero) return true;
                    if (string.IsNullOrEmpty(TitleOf(hWnd))) return true;
                    RECT rect;
                    if (!GetWindowRect(hWnd, out rect)) return true;
                    long width = Math.Max(0, rect.Right - rect.Left);
                    long height = Math.Max(0, rect.Bottom - rect.Top);
                    long area = width * height;
                    if (area > bestArea)
                    {
                        bestArea = area;
                        found = hWnd;
                    }
                    return true;
                }, IntPtr.Zero);
            }
            catch
            {
                /* best effort */
            }
            return found;
        }

        // Posts WM_CLOSE to the main window belonging to pid. Chromium browsers
        // own several small helper windows, so picking the largest titled,
        // unowned visible top-level window avoids closing a helper/tooltip.
        public static IntPtr CloseWindowForPid(uint pid)
        {
            IntPtr found = FindMainWindowForPid(pid);
            if (found != IntPtr.Zero)
            {
                try
                {
                    PostMessage(found, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
                }
                catch
                {
                    /* best effort */
                }
            }
            return found;
        }
    }

    internal class Program
    {
        private static readonly JavaScriptSerializer Serializer = new JavaScriptSerializer();
        private static readonly Mapper Mapper = new Mapper();
        private static readonly Queue<Dictionary<string, object>> Commands = new Queue<Dictionary<string, object>>();
        private static readonly AutoResetEvent CommandSignal = new AutoResetEvent(false);
        private static readonly object CommandGate = new object();
        private static volatile bool running = true;
        private static bool simulate = false;
        private static bool guideWatch = false;
        private static bool testGuide = false;
        private static bool sdlReady = false;
        private const int GuideButtonIndex = 5; // SDL_GAMEPAD_BUTTON_GUIDE
        private static readonly Dictionary<int, PadInfo> openedPads = new Dictionary<int, PadInfo>();
        private static readonly HashSet<int> ignoredVirtualIds = new HashSet<int>();
        private static int selectedPadId = -1;
        private static string selectedPadName = null;
        private static DateTime lastPadRefresh = DateTime.MinValue;
        private static string lastPadSnapshot = null;
        private static DateTime lastPadEmit = DateTime.MinValue;
        private static string pendingProfileId = null;
        private static string pendingProfileName = null;
        private static bool toggleComboLatch = false;
        private static bool toggleComboFired = false;
        private static DateTime toggleComboSince = DateTime.MinValue;
        private static bool exitComboLatch = false;
        private static bool exitComboFired = false;
        private static DateTime exitComboSince = DateTime.MinValue;
        private static bool keyboardHotkeyLatch = false;
        private static bool suspended = false;
        private static bool keyHelperMode = false;

        // Clicking both sticks (L3 + R3) while a ReComp session is running asks
        // Metro to switch between the game's controller profile and the
        // launcher mouse-and-keys profile. The combo is only emitted after a
        // short hold so a quick stick click never toggles it by accident.
        private static bool UpdateToggleCombo(InputState state)
        {
            bool held = state != null && state.Buttons.Contains("L3") && state.Buttons.Contains("R3");
            if (!held)
            {
                toggleComboLatch = false;
                toggleComboFired = false;
                toggleComboSince = DateTime.MinValue;
                return false;
            }
            if (!toggleComboLatch)
            {
                toggleComboLatch = true;
                toggleComboFired = false;
                toggleComboSince = DateTime.UtcNow;
            }
            else if (!toggleComboFired && (DateTime.UtcNow - toggleComboSince).TotalMilliseconds >= 300)
            {
                toggleComboFired = true;
                Out.Emit(new Dictionary<string, object>
                {
                    { "type", "hotkey" },
                    { "name", "toggle-launcher" },
                });
            }
            return true;
        }

        // Holding View/Share (Back) + Menu/Options (Start) for about a second
        // asks Metro to close the active web app window cleanly.
        private static bool UpdateExitCombo(InputState state)
        {
            bool held = state != null && state.Buttons.Contains("Back") && state.Buttons.Contains("Start");
            if (!held)
            {
                exitComboLatch = false;
                exitComboFired = false;
                exitComboSince = DateTime.MinValue;
                return false;
            }
            if (!exitComboLatch)
            {
                exitComboLatch = true;
                exitComboFired = false;
                exitComboSince = DateTime.UtcNow;
            }
            else if (!exitComboFired && (DateTime.UtcNow - exitComboSince).TotalMilliseconds >= 900)
            {
                exitComboFired = true;
                Out.Emit(new Dictionary<string, object>
                {
                    { "type", "hotkey" },
                    { "name", "exit-webapp" },
                });
            }
            return true;
        }

        // A single click of the right stick (R3) asks Metro to toggle the
        // floating keyboard while a MetroX web app is open. Rising edge only,
        // so the hotkey cannot repeat while the button is held. Metro ignores
        // it outside web app sessions (ReComps keep using L3 + R3).
        private static void UpdateKeyboardHotkey(InputState state)
        {
            bool held = state != null && state.Buttons.Contains("R3");
            if (!held)
            {
                keyboardHotkeyLatch = false;
                return;
            }
            if (keyboardHotkeyLatch) return;
            keyboardHotkeyLatch = true;
            Out.Emit(new Dictionary<string, object>
            {
                { "type", "hotkey" },
                { "name", "toggle-keyboard" },
            });
        }

        private static InputState SafeMappedState(InputState state, bool stickCombo, bool exitCombo)
        {
            if (stickCombo && exitCombo) return WithoutButtons(state, "L3", "R3", "Back", "Start");
            if (stickCombo) return WithoutButtons(state, "L3", "R3");
            if (exitCombo) return WithoutButtons(state, "Back", "Start");
            return state;
        }

        private static InputState WithoutButtons(InputState state, params string[] names)
        {
            var copy = new InputState
            {
                LeftX = state.LeftX,
                LeftY = state.LeftY,
                RightX = state.RightX,
                RightY = state.RightY,
                LeftTrigger = state.LeftTrigger,
                RightTrigger = state.RightTrigger,
            };
            foreach (string name in state.Buttons)
            {
                if (Array.IndexOf(names, name) < 0) copy.Buttons.Add(name);
            }
            return copy;
        }

        private static int Main(string[] args)
        {
            foreach (string arg in args)
            {
                if (string.Equals(arg, "--simulate", StringComparison.OrdinalIgnoreCase)) simulate = true;
                else if (string.Equals(arg, "--guide-watch", StringComparison.OrdinalIgnoreCase)) guideWatch = true;
                else if (string.Equals(arg, "--test-guide", StringComparison.OrdinalIgnoreCase)) testGuide = true;
                else if (string.Equals(arg, "--key-helper", StringComparison.OrdinalIgnoreCase)) keyHelperMode = true;
            }
            if (keyHelperMode) return RunKeyHelper();
            try
            {
                Console.InputEncoding = new UTF8Encoding(false);
                Console.OutputEncoding = new UTF8Encoding(false);
            }
            catch
            {
                /* older consoles can reject the encoding assignment; ASCII still works for protocol */
            }

            var inputThread = new Thread(ReadStdin);
            inputThread.IsBackground = true;
            inputThread.Start();

            if (!simulate)
            {
                try
                {
                    sdlReady = Native.SDL_Init(Native.SDL_INIT_GAMEPAD);
                    if (!sdlReady)
                    {
                        string err = Marshal.PtrToStringAnsi(Native.SDL_GetError()) ?? "unknown SDL error";
                        Out.Error("SDL controller input could not start: " + err);
                    }
                }
                catch (Exception ex)
                {
                    sdlReady = false;
                    Out.Error("SDL controller input could not start: " + ex.Message);
                }
            }

            Out.Emit(new Dictionary<string, object>
            {
                { "type", "ready" },
                { "sdl", sdlReady },
                { "simulate", simulate },
                { "guideWatch", guideWatch },
            });

            if (guideWatch)
            {
                RunGuideWatch();
                Shutdown();
                return 0;
            }

            if (!simulate && sdlReady)
            {
                RefreshPads();
            }

            var clock = Stopwatch.StartNew();
            long lastTick = clock.ElapsedTicks;
            while (running)
            {
                bool hadCommand = DrainCommands();
                if (simulate)
                {
                    if (!hadCommand) CommandSignal.WaitOne(2);
                    continue;
                }
                long nowTicks = clock.ElapsedTicks;
                double dt = (nowTicks - lastTick) / (double)Stopwatch.Frequency;
                if (dt < 0.006)
                {
                    Thread.Sleep(1);
                    continue;
                }
                if (dt > 0.05) dt = 0.05;
                lastTick = nowTicks;
                if (sdlReady && (DateTime.UtcNow - lastPadRefresh).TotalMilliseconds >= 400)
                {
                    RefreshPads();
                }
                if (sdlReady) Native.SDL_PumpEvents();
                if (sdlReady) Native.SDL_UpdateGamepads();
                PadInfo pad = SelectPad();
                if (pad != null)
                {
                    InputState state = ReadState(pad);
                    bool combo = UpdateToggleCombo(state);
                    bool exitCombo = UpdateExitCombo(state);
                    UpdateKeyboardHotkey(state);
                    if (suspended)
                    {
                        Mapper.Tick(null, false, dt);
                    }
                    else
                    {
                        Mapper.Tick(SafeMappedState(state, combo, exitCombo), true, dt);
                    }
                }
                else
                {
                    UpdateToggleCombo(null);
                    UpdateExitCombo(null);
                    UpdateKeyboardHotkey(null);
                    Mapper.Tick(null, false, dt);
                }
            }
            Shutdown();
            return 0;
        }

        // Watches every connected physical controller for the Home / Guide / PS
        // button without hijacking any other input. Used by Metro's optional
        // "Home button opens MetroX" setting, and works while Metro is in the
        // tray or another app has focus.
        private static void RunGuideWatch()
        {
            var previous = new Dictionary<int, bool>();
            DateTime lastRefresh = DateTime.MinValue;
            while (running)
            {
                DrainCommands();
                if (sdlReady)
                {
                    if ((DateTime.UtcNow - lastRefresh).TotalMilliseconds >= 250)
                    {
                        RefreshPads();
                        lastRefresh = DateTime.UtcNow;
                    }
                    Native.SDL_PumpEvents();
                    Native.SDL_UpdateGamepads();
                    var seen = new HashSet<int>();
                    var snapshot = new List<PadInfo>(openedPads.Values);
                    foreach (PadInfo pad in snapshot)
                    {
                        if (!Native.SDL_GamepadConnected(pad.Handle)) continue;
                        seen.Add(pad.Id);
                        bool pressed = Native.SDL_GetGamepadButton(pad.Handle, GuideButtonIndex);
                        bool was = false;
                        previous.TryGetValue(pad.Id, out was);
                        if (pressed && !was) EmitGuide(pad, false);
                        previous[pad.Id] = pressed;
                    }
                    var stale = new List<int>();
                    foreach (int id in previous.Keys)
                    {
                        if (!seen.Contains(id)) stale.Add(id);
                    }
                    foreach (int id in stale) previous.Remove(id);

                    // Also stream the selected pad's live state so MetroX can
                    // navigate from SDL input even when Chromium's Gamepad API
                    // lost the controller to HidHide and cannot rediscover it.
                    PadInfo active = SelectPad();
                    if (active != null)
                    {
                        DateTime now = DateTime.UtcNow;
                        if ((now - lastPadEmit).TotalMilliseconds >= 16)
                        {
                            InputState input = ReadState(active);
                            var payload = new Dictionary<string, object>
                            {
                                { "type", "pad" },
                                { "connected", true },
                                { "id", active.Id },
                                { "name", active.Name },
                                { "vendor", (int)active.Vendor },
                                { "product", (int)active.Product },
                                { "buttons", new List<string>(input.Buttons) },
                                {
                                    "axes",
                                    new double[]
                                    {
                                        QuantizeBridgeAxis(input.LeftX),
                                        QuantizeBridgeAxis(input.LeftY),
                                        QuantizeBridgeAxis(input.RightX),
                                        QuantizeBridgeAxis(input.RightY),
                                    }
                                },
                                {
                                    "triggers",
                                    new double[]
                                    {
                                        QuantizeBridgeAxis(input.LeftTrigger),
                                        QuantizeBridgeAxis(input.RightTrigger),
                                    }
                                },
                            };
                            string serialized = Serializer.Serialize(payload);
                            if (serialized != lastPadSnapshot)
                            {
                                Out.Emit(payload);
                                lastPadSnapshot = serialized;
                            }
                            lastPadEmit = now;
                        }
                    }
                    else if (lastPadSnapshot != null)
                    {
                        Out.Emit(new Dictionary<string, object>
                        {
                            { "type", "pad" },
                            { "connected", false },
                        });
                        lastPadSnapshot = null;
                    }
                }
                Thread.Sleep(8);
            }
        }

        // Physical sticks rest with small analog jitter; collapse it and round
        // so the bridge only reports meaningful changes.
        private static double QuantizeBridgeAxis(double value)
        {
            if (double.IsNaN(value) || Math.Abs(value) < 0.12) return 0;
            return Math.Round(value, 2);
        }

        private static void EmitGuide(PadInfo pad, bool simulated)
        {
            var payload = new Dictionary<string, object>
            {
                { "type", "guide" },
                { "test", simulated },
            };
            if (pad != null)
            {
                payload["name"] = pad.Name;
                payload["vendor"] = (int)pad.Vendor;
                payload["product"] = (int)pad.Product;
                payload["path"] = pad.Path ?? "";
                payload["id"] = pad.Id;
            }
            else
            {
                payload["name"] = "Simulated Controller";
                payload["vendor"] = 0;
                payload["product"] = 0;
                payload["path"] = "";
            }
            Out.Emit(payload);
        }

        private static void Shutdown()
        {
            try { Mapper.Reset(); } catch { }
            try { OutputBridge.Shutdown(); } catch { }
            try
            {
                foreach (PadInfo pad in openedPads.Values)
                {
                    Native.SDL_CloseGamepad(pad.Handle);
                }
                openedPads.Clear();
            }
            catch { }
            if (sdlReady)
            {
                try { Native.SDL_Quit(); } catch { }
                sdlReady = false;
            }
        }

        private static void ReadStdin()
        {
            try
            {
                string line;
                while ((line = Console.In.ReadLine()) != null)
                {
                    if (string.IsNullOrWhiteSpace(line)) continue;
                    Dictionary<string, object> command;
                    try
                    {
                        command = Serializer.Deserialize<Dictionary<string, object>>(line);
                    }
                    catch
                    {
                        Out.Error("Invalid command line.");
                        continue;
                    }
                    if (command == null) continue;
                    string type = command.ContainsKey("type") ? Convert.ToString(command["type"]) : "";
                    if (type == "stop")
                    {
                        running = false;
                        CommandSignal.Set();
                        return;
                    }
                    lock (CommandGate)
                    {
                        Commands.Enqueue(command);
                    }
                    CommandSignal.Set();
                }
            }
            catch
            {
                /* stdin closed */
            }
            running = false;
            CommandSignal.Set();
        }

        private static bool DrainCommands()
        {
            bool any = false;
            while (true)
            {
                Dictionary<string, object> command = null;
                lock (CommandGate)
                {
                    if (Commands.Count > 0) command = Commands.Dequeue();
                }
                if (command == null) break;
                any = true;
                ExecuteCommand(command);
            }
            return any;
        }

        private static void ExecuteCommand(Dictionary<string, object> command)
        {
            string type = command.ContainsKey("type") ? Convert.ToString(command["type"]) : "";
            if (type == "configure")
            {
                ControllerProfile next = null;
                if (command.ContainsKey("profile") && command["profile"] != null)
                {
                    try
                    {
                        string json = Serializer.Serialize(command["profile"]);
                        next = Serializer.Deserialize<ControllerProfile>(json);
                        if (next != null) next.Normalize();
                    }
                    catch (Exception ex)
                    {
                        Out.Error("Invalid profile: " + ex.Message);
                        next = null;
                    }
                }
                pendingProfileId = command.ContainsKey("profileId") ? Convert.ToString(command["profileId"]) : null;
                pendingProfileName = command.ContainsKey("profileName") ? Convert.ToString(command["profileName"]) : null;
                ApplyProfile(next);
            }
            else if (type == "suspend")
            {
                object value;
                bool next = false;
                if (command.TryGetValue("suspended", out value) && value != null)
                {
                    bool parsed;
                    if (bool.TryParse(Convert.ToString(value), out parsed)) next = parsed;
                }
                suspended = next;
                if (suspended) Mapper.Tick(null, false, 0.008);
                Out.Emit(new Dictionary<string, object>
                {
                    { "type", "suspended" },
                    { "suspended", suspended },
                });
            }
            else if (type == "input" && simulate)
            {
                InputState state = ParseInputState(command);
                bool combo = UpdateToggleCombo(state);
                bool exitCombo = UpdateExitCombo(state);
                UpdateKeyboardHotkey(state);
                if (suspended)
                {
                    Mapper.Tick(null, false, 0.008);
                }
                else
                {
                    Mapper.Tick(SafeMappedState(state, combo, exitCombo), true, 0.008);
                }
            }
            else if (type == "test-guide" && testGuide)
            {
                EmitGuide(null, true);
            }
            else if (type == "test-pad" && testGuide)
            {
                bool connected = true;
                object connectedObj;
                if (command.TryGetValue("connected", out connectedObj) && connectedObj != null)
                {
                    bool parsed;
                    if (bool.TryParse(Convert.ToString(connectedObj), out parsed)) connected = parsed;
                }
                var payload = new Dictionary<string, object>
                {
                    { "type", "pad" },
                    { "connected", connected },
                    { "id", 9001 },
                    { "name", "Simulated Controller" },
                    { "vendor", 0x054c },
                    { "product", 0x05c4 },
                };
                if (connected)
                {
                    var buttons = new List<string>();
                    object buttonsObj;
                    if (command.TryGetValue("buttons", out buttonsObj) && buttonsObj is System.Collections.IEnumerable && !(buttonsObj is string))
                    {
                        foreach (object item in (System.Collections.IEnumerable)buttonsObj)
                        {
                            if (item != null) buttons.Add(Convert.ToString(item));
                        }
                    }
                    var axes = new List<double>();
                    object axesObj;
                    if (command.TryGetValue("axes", out axesObj) && axesObj is System.Collections.IEnumerable && !(axesObj is string))
                    {
                        foreach (object item in (System.Collections.IEnumerable)axesObj)
                        {
                            double value;
                            if (double.TryParse(Convert.ToString(item, CultureInfo.InvariantCulture), NumberStyles.Float, CultureInfo.InvariantCulture, out value)) axes.Add(value);
                        }
                    }
                    payload["buttons"] = buttons;
                    payload["axes"] = axes.ToArray();
                    payload["triggers"] = new double[] { 0, 0 };
                }
                Out.Emit(payload);
            }
        }

        private static InputState ParseInputState(Dictionary<string, object> command)
        {
            var state = new InputState();
            object rawState;
            Dictionary<string, object> map = null;
            if (command.TryGetValue("state", out rawState) && rawState is Dictionary<string, object>)
            {
                map = (Dictionary<string, object>)rawState;
            }
            if (map == null) return state;
            object buttonsObj;
            if (map.TryGetValue("buttons", out buttonsObj))
            {
                var list = buttonsObj as System.Collections.IEnumerable;
                if (list != null && !(buttonsObj is string))
                {
                    foreach (object item in list)
                    {
                        string name = Convert.ToString(item);
                        if (!string.IsNullOrEmpty(name)) state.Buttons.Add(name);
                    }
                }
            }
            state.LeftX = ReadDouble(map, "leftX");
            state.LeftY = ReadDouble(map, "leftY");
            state.RightX = ReadDouble(map, "rightX");
            state.RightY = ReadDouble(map, "rightY");
            state.LeftTrigger = ReadDouble(map, "leftTrigger");
            state.RightTrigger = ReadDouble(map, "rightTrigger");
            return state;
        }

        private static double ReadDouble(Dictionary<string, object> map, string key)
        {
            object value;
            if (!map.TryGetValue(key, out value) || value == null) return 0;
            double result;
            if (double.TryParse(Convert.ToString(value, CultureInfo.InvariantCulture), NumberStyles.Float, CultureInfo.InvariantCulture, out result)) return result;
            return 0;
        }

        private static void ApplyProfile(ControllerProfile next)
        {
            Mapper.Reset();
            bool wantVirtual = next != null && string.Equals(next.virtualController, "xbox360", StringComparison.OrdinalIgnoreCase);
            if (wantVirtual)
            {
                bool hadVirtual = OutputBridge.VirtualActive;
                List<int> before = simulate || hadVirtual ? null : ListGamepadIds();
                bool ok = OutputBridge.EnsureVirtual(simulate);
                if (ok && !simulate && before != null && !hadVirtual) DiscoverVirtualPad(before);
            }
            else
            {
                OutputBridge.RemoveVirtual();
            }
            Mapper.SetProfile(next);
            PadInfo pad = SelectPad();
            Out.Emit(new Dictionary<string, object>
            {
                { "type", "status" },
                { "profileId", pendingProfileId },
                { "profileName", pendingProfileName },
                { "mapping", next != null },
                { "virtual", OutputBridge.VirtualActive },
                { "vigem", OutputBridge.DriverConnected },
                { "slot", (OutputBridge.VirtualActive && OutputBridge.VirtualUserIndex < 4) ? (object)OutputBridge.VirtualUserIndex : null },
                { "controller", pad != null ? pad.Name : null },
            });
        }

        private static List<int> ListGamepadIds()
        {
            var ids = new List<int>();
            if (!sdlReady) return ids;
            Native.SDL_PumpEvents();
            Native.SDL_UpdateJoysticks();
            int count = 0;
            IntPtr arr = Native.SDL_GetJoysticks(out count);
            if (arr == IntPtr.Zero) return ids;
            try
            {
                for (int i = 0; i < count; i++)
                {
                    int id = Marshal.ReadInt32(arr, i * 4);
                    if (Native.SDL_IsGamepad(id)) ids.Add(id);
                }
            }
            finally
            {
                Native.SDL_free(arr);
            }
            return ids;
        }

        private static void DiscoverVirtualPad(List<int> before)
        {
            // The virtual Xbox pad shows up as a new XInput gamepad in SDL a
            // moment after vigem_target_add. Remember its instance id so the
            // mapper never reads its own virtual output as physical input.
            var beforeSet = new HashSet<int>(before);
            for (int attempt = 0; attempt < 20; attempt++)
            {
                Thread.Sleep(50);
                List<int> now = ListGamepadIds();
                foreach (int id in now)
                {
                    if (beforeSet.Contains(id)) continue;
                    PadInfo pad;
                    if (openedPads.TryGetValue(id, out pad))
                    {
                        // never treat a previously known physical pad as virtual
                        continue;
                    }
                    ignoredVirtualIds.Add(id);
                }
                if (ignoredVirtualIds.Count > 0) break;
            }
        }

        private static void RefreshPads()
        {
            Native.SDL_PumpEvents();
            Native.SDL_UpdateJoysticks();
            lastPadRefresh = DateTime.UtcNow;
            var present = new HashSet<int>();
            int count = 0;
            IntPtr arr = Native.SDL_GetJoysticks(out count);
            if (arr != IntPtr.Zero)
            {
                try
                {
                    for (int i = 0; i < count; i++)
                    {
                        int id = Marshal.ReadInt32(arr, i * 4);
                        if (Native.SDL_IsGamepad(id)) present.Add(id);
                    }
                }
                finally
                {
                    Native.SDL_free(arr);
                }
            }
            var toRemove = new List<int>();
            foreach (int id in openedPads.Keys)
            {
                PadInfo pad = openedPads[id];
                if (!present.Contains(id) || !Native.SDL_GamepadConnected(pad.Handle)) toRemove.Add(id);
            }
            foreach (int id in toRemove)
            {
                PadInfo pad = openedPads[id];
                openedPads.Remove(id);
                try { Native.SDL_CloseGamepad(pad.Handle); } catch { }
                if (id == selectedPadId)
                {
                    selectedPadId = -1;
                    selectedPadName = null;
                }
            }
            foreach (int id in present)
            {
                if (openedPads.ContainsKey(id) || ignoredVirtualIds.Contains(id)) continue;
                IntPtr handle = Native.SDL_OpenGamepad(id);
                if (handle == IntPtr.Zero) continue;
                var pad = new PadInfo();
                pad.Id = id;
                pad.Handle = handle;
                IntPtr namePtr = Native.SDL_GetGamepadName(handle);
                pad.Name = namePtr == IntPtr.Zero ? "Controller" : (Marshal.PtrToStringAnsi(namePtr) ?? "Controller");
                pad.Vendor = Native.SDL_GetGamepadVendor(handle);
                pad.Product = Native.SDL_GetGamepadProduct(handle);
                IntPtr joy = Native.SDL_GetGamepadJoystick(handle);
                IntPtr pathPtr = joy == IntPtr.Zero ? IntPtr.Zero : Native.SDL_GetJoystickPath(joy);
                pad.Path = pathPtr == IntPtr.Zero ? "" : (Marshal.PtrToStringAnsi(pathPtr) ?? "");
                openedPads[id] = pad;
            }
            SelectPad();
        }

        private static PadInfo SelectPad()
        {
            PadInfo best = null;
            foreach (PadInfo pad in openedPads.Values)
            {
                if (ignoredVirtualIds.Contains(pad.Id)) continue;
                if (!Native.SDL_GamepadConnected(pad.Handle)) continue;
                if (best == null || pad.Id < best.Id) best = pad;
            }
            if (best == null)
            {
                if (selectedPadId != -1)
                {
                    selectedPadId = -1;
                    selectedPadName = null;
                    Out.Emit(new Dictionary<string, object> { { "type", "controller" }, { "connected", false } });
                }
                return null;
            }
            if (best.Id != selectedPadId)
            {
                selectedPadId = best.Id;
                selectedPadName = best.Name;
                Out.Emit(new Dictionary<string, object>
                {
                    { "type", "controller" },
                    { "connected", true },
                    { "name", best.Name },
                    { "vendor", (int)best.Vendor },
                    { "product", (int)best.Product },
                    { "path", best.Path },
                    { "id", best.Id },
                });
            }
            return best;
        }

        private static int SdlButtonFor(string phys)
        {
            switch (phys)
            {
                case "A": return 0;       // SOUTH
                case "B": return 1;       // EAST
                case "X": return 2;       // WEST
                case "Y": return 3;       // NORTH
                case "Back": return 4;    // BACK / Create / Share
                case "Guide": return 5;   // GUIDE / PS
                case "Start": return 6;   // START / Options
                case "L3": return 7;
                case "R3": return 8;
                case "LB": return 9;
                case "RB": return 10;
                case "Up": return 11;
                case "Down": return 12;
                case "Left": return 13;
                case "Right": return 14;
                case "Share": return 15;   // MISC1 (Xbox Share / PS5 mic)
                case "Touchpad": return 20; // PS4/PS5 touchpad click
                default: return -1;
            }
        }

        private static InputState ReadState(PadInfo pad)
        {
            var state = new InputState();
            foreach (string phys in Mapper.PhysicalButtons)
            {
                int sdl = SdlButtonFor(phys);
                if (sdl < 0) continue;
                if (Native.SDL_GetGamepadButton(pad.Handle, sdl)) state.Buttons.Add(phys);
            }
            state.LeftX = ClampAxis(Native.SDL_GetGamepadAxis(pad.Handle, 0));
            state.LeftY = ClampAxis(Native.SDL_GetGamepadAxis(pad.Handle, 1));
            state.RightX = ClampAxis(Native.SDL_GetGamepadAxis(pad.Handle, 2));
            state.RightY = ClampAxis(Native.SDL_GetGamepadAxis(pad.Handle, 3));
            state.LeftTrigger = ClampTrigger(Native.SDL_GetGamepadAxis(pad.Handle, 4));
            state.RightTrigger = ClampTrigger(Native.SDL_GetGamepadAxis(pad.Handle, 5));
            return state;
        }

        private static double ClampAxis(short value)
        {
            double v = value / 32767.0;
            if (v < -1.0) v = -1.0;
            if (v > 1.0) v = 1.0;
            return v;
        }

        private static string CmdString(Dictionary<string, object> command, string key)
        {
            object value;
            if (command.TryGetValue(key, out value) && value != null) return Convert.ToString(value) ?? "";
            return "";
        }

        private static long CmdLong(Dictionary<string, object> command, string key)
        {
            object value;
            if (command.TryGetValue(key, out value) && value != null)
            {
                long parsed;
                if (long.TryParse(Convert.ToString(value), out parsed)) return parsed;
            }
            return 0;
        }

        private static bool CmdBool(Dictionary<string, object> command, string key)
        {
            object value;
            if (command.TryGetValue(key, out value) && value != null)
            {
                if (value is bool) return (bool)value;
                bool parsed;
                if (bool.TryParse(Convert.ToString(value), out parsed)) return parsed;
            }
            return false;
        }

        // Lightweight stdin/stdout mode used by the Metro floating keyboard to
        // inspect/focus windows, type Unicode text and post WM_CLOSE to an app.
        // It never initializes SDL, ViGEm or SendInput's controller mapping.
        private static int RunKeyHelper()
        {
            try
            {
                Console.InputEncoding = new UTF8Encoding(false);
                Console.OutputEncoding = new UTF8Encoding(false);
            }
            catch
            {
                /* ASCII protocol still works */
            }
            Out.Emit(new Dictionary<string, object>
            {
                { "type", "ready" },
                { "keyHelper", true },
            });
            string line;
            while ((line = Console.In.ReadLine()) != null)
            {
                if (string.IsNullOrWhiteSpace(line)) continue;
                Dictionary<string, object> command;
                try
                {
                    command = Serializer.Deserialize<Dictionary<string, object>>(line);
                }
                catch
                {
                    Out.Error("Invalid key-helper command.");
                    continue;
                }
                if (command == null) continue;
                string type = CmdString(command, "type");
                long id = CmdLong(command, "id");
                if (type == "stop") break;
                if (type == "foreground")
                {
                    IntPtr h = DesktopKeys.Foreground();
                    Out.Emit(new Dictionary<string, object>
                    {
                        { "type", "result" },
                        { "id", id },
                        { "hwnd", h.ToInt64() },
                        { "pid", (int)DesktopKeys.PidOf(h) },
                        { "title", DesktopKeys.TitleOf(h) },
                    });
                }
                else if (type == "focus")
                {
                    IntPtr target = new IntPtr(CmdLong(command, "hwnd"));
                    bool ok = DesktopKeys.FocusAndWait(target, 3);
                    Out.Emit(new Dictionary<string, object>
                    {
                        { "type", "done" },
                        { "id", id },
                        { "ok", ok },
                        { "hwnd", DesktopKeys.Foreground().ToInt64() },
                    });
                }
                else if (type == "send")
                {
                    IntPtr target = new IntPtr(CmdLong(command, "hwnd"));
                    string text = CmdString(command, "text");
                    bool enter = CmdBool(command, "enter");
                    bool focused = false;
                    if (target != IntPtr.Zero)
                    {
                        focused = DesktopKeys.FocusAndWait(target, 5);
                        if (focused)
                        {
                            Thread.Sleep(70);
                            Injector.Text(text);
                            if (enter)
                            {
                                Thread.Sleep(25);
                                Injector.Key("ENTER", true);
                                Injector.Key("ENTER", false);
                            }
                        }
                    }
                    Out.Emit(new Dictionary<string, object>
                    {
                        { "type", "done" },
                        { "id", id },
                        { "focused", focused },
                        { "hwnd", DesktopKeys.Foreground().ToInt64() },
                    });
                }
                else if (type == "key")
                {
                    string name = CmdString(command, "name");
                    bool down = CmdBool(command, "down");
                    Injector.Key(name, down);
                    Out.Emit(new Dictionary<string, object>
                    {
                        { "type", "done" },
                        { "id", id },
                        { "ok", true },
                    });
                }
                else if (type == "findwindow")
                {
                    IntPtr found = DesktopKeys.FindMainWindowForPid((uint)Math.Max(0, CmdLong(command, "pid")));
                    Out.Emit(new Dictionary<string, object>
                    {
                        { "type", "result" },
                        { "id", id },
                        { "hwnd", found.ToInt64() },
                    });
                }
                else if (type == "close")
                {
                    IntPtr closed = DesktopKeys.CloseWindowForPid((uint)Math.Max(0, CmdLong(command, "pid")));
                    Out.Emit(new Dictionary<string, object>
                    {
                        { "type", "done" },
                        { "id", id },
                        { "closed", closed != IntPtr.Zero },
                    });
                }
                else
                {
                    Out.Error("Unknown key-helper command: " + type);
                }
            }
            return 0;
        }

        private static double ClampTrigger(short value)
        {
            double v = value / 32767.0;
            if (v < 0.0) v = 0.0;
            if (v > 1.0) v = 1.0;
            return v;
        }
    }
}
