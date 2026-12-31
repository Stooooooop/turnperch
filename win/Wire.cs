// The wire never reads agent files. Every hit target points to a monitor row ID.
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Linq;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace TurnPerch
{
    sealed class Wire : Form
    {
        const int Rail = 35;
        int Slot { get { return privateMode ? 66 : 98; } }
        int HeightDip { get { return privateMode ? 94 : 108; } }
        enum Side { None, Left, Top, Right, Bottom }
        static readonly Color Ink = Color.FromArgb(8, 48, 50);
        static readonly Color Mist = Color.FromArgb(174, 212, 203);
        static readonly Color Stone = Color.FromArgb(94, 136, 139);
        readonly Timer pulse = new Timer { Interval = 90 };
        readonly Timer foldDelay = new Timer { Interval = 1500 };
        readonly ToolTip tip = new ToolTip { InitialDelay = 150, ReshowDelay = 50, AutoPopDelay = 12000, ShowAlways = true };
        readonly Font codeFont = new Font("Segoe UI", 12, FontStyle.Bold, GraphicsUnit.Pixel);
        readonly Font small = new Font("Segoe UI", 10, FontStyle.Bold, GraphicsUnit.Pixel);
        readonly Font nameFont = new Font("Segoe UI", 11, FontStyle.Regular, GraphicsUnit.Pixel);
        readonly StringFormat center = new StringFormat {Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center,
            Trimming = StringTrimming.EllipsisCharacter, FormatFlags = StringFormatFlags.NoWrap};
        readonly Action<string> pick;
        readonly Action hideWire;
        readonly float scale;
        Row[] birds = new Row[0];
        int page, slots = 1, tick;
        bool placed, animated, moving, privateMode, autoHide, folded;
        Rectangle expanded;
        Side edge;
        Point offset;
        string pressed, hover;

        public Wire(Action<string> select, Action hide)
        {
            pick = select;
            hideWire = hide;
            AutoScaleMode = AutoScaleMode.None;
            StartPosition = FormStartPosition.Manual;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = DoubleBuffered = true;
            BackColor = Ink;
            Text = "TurnPerch · " + Board.T("Session birds", "会话小鸟");
            using (Graphics g = Graphics.FromHwnd(IntPtr.Zero)) scale = g.DpiX / 96f;
            pulse.Tick += delegate { tick = (tick + 1) % 360; Invalidate(); };
            foldDelay.Tick += delegate {
                foldDelay.Stop();
                if (!Visible || moving || Capture || folded || !autoHide || Bounds.Contains(Cursor.Position)) return;
                Fold(Screen.FromRectangle(Bounds).WorkingArea);
            };
        }

        protected override bool ShowWithoutActivation { get { return true; } }
        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams p = base.CreateParams;
                p.ExStyle |= 0x08000000 | 0x00000080; // WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW
                return p;
            }
        }

        int Pages { get { return Math.Max(1, (birds.Length + slots - 1) / slots); } }
        int WidthDip { get { return Rail * 2 + slots * Slot; } }
        int Px(int value) { return (int)Math.Ceiling(value * scale); }

        static string SortKey(Row row)
        {
            string value = Board.Code(row);
            int split = value.Length;
            while (split > 0 && Char.IsDigit(value[split-1])) --split;
            return value.Substring(0, split) + value.Substring(split).PadLeft(8, '0');
        }

        [DllImport("user32.dll", EntryPoint = "SystemParametersInfoW", ExactSpelling = true)]
        static extern bool ReadSetting(uint action, uint param, out int result, uint flags);

        internal void Sync(Row[] rows, bool show, bool animate, bool hiddenTest = false,
            bool hideNames = false, bool autoHideAtEdge = false)
        {
            int motion;
            if (privateMode != hideNames) { tip.RemoveAll(); hover = null; }
            privateMode = hideNames;
            autoHide = autoHideAtEdge;
            animated = !hiddenTest && animate && ReadSetting(0x1042, 0, out motion, 0) && motion != 0; // SPI_GETCLIENTAREAANIMATION
            birds = rows.OrderBy(SortKey, StringComparer.Ordinal).ThenBy(r => r.id, StringComparer.Ordinal).ToArray();
            if (!show || birds.Length == 0)
            {
                pulse.Stop();
                foldDelay.Stop();
                moving = false;
                hover = pressed = null;
                tip.RemoveAll();
                if (Visible) Hide();
                if (folded) { folded = false; SetFrame(expanded); }
                return;
            }
            Rectangle work = (placed ? Screen.FromRectangle(Bounds) : Screen.FromPoint(Cursor.Position)).WorkingArea;
            slots = Math.Min(birds.Length, Math.Max(1, Math.Min(8, ((int)(work.Width / scale) - 2*Rail - 24) / Slot)));
            page = Math.Min(page, Pages - 1);
            Size size = new Size(Px(WidthDip), Px(HeightDip));
            var previous = folded ? expanded : Bounds;
            var frame = new Rectangle(previous.Location, size);
            if (!placed)
            {
                frame.Location = new Point(work.Right - size.Width - Px(16), work.Bottom - size.Height - Px(16));
                placed = true;
            }
            else if (!moving)
            {
                // Keep the same edge when adding a bird or hiding the short names.
                if (work.Right - previous.Right <= Px(16)) frame.X = previous.Right - frame.Width;
                if (work.Bottom - previous.Bottom <= Px(16)) frame.Y = previous.Bottom - frame.Height;
            }
            if (!moving) frame = Clamp(frame, work);
            if (folded && autoHide)
            {
                expanded = frame;
                SetFrame(Tab(expanded, edge));
                Invalidate();
                return;
            }
            folded = false;
            SetFrame(frame);
            if (hiddenTest) return;
            if (!Visible) Show();
            pulse.Enabled = animated;
            HoverAt(PointToClient(Cursor.Position));
            ScheduleFold();
            Invalidate();
        }

        void SetFrame(Rectangle frame)
        {
            bool resized = ClientSize != frame.Size || Region == null;
            if (Bounds != frame) Bounds = frame;
            if (resized)
            {
                int d = Math.Min(Px(32), Height);
                using (var shape = new GraphicsPath())
                {
                    shape.AddArc(0, 0, d, d, 180, 90);
                    shape.AddArc(Width - d, 0, d, d, 270, 90);
                    shape.AddArc(Width - d, Height - d, d, d, 0, 90);
                    shape.AddArc(0, Height - d, d, d, 90, 90);
                    shape.CloseFigure();
                    Region = new Region(shape);
                }
            }
        }

        static Rectangle Clamp(Rectangle frame, Rectangle work)
        {
            frame.X = Math.Max(work.Left, Math.Min(frame.Left, work.Right - frame.Width));
            frame.Y = Math.Max(work.Top, Math.Min(frame.Top, work.Bottom - frame.Height));
            return frame;
        }

        Side Nearest(Rectangle work)
        {
            int[] margins = {Left - work.Left, Top - work.Top, work.Right - Right, work.Bottom - Bottom};
            int closest = margins.Min();
            return closest > Px(12) ? Side.None : (Side)(1 + Array.IndexOf(margins, closest));
        }

        Rectangle Tab(Rectangle frame, Side side)
        {
            var size = new Size(Px(56), Px(30));
            int x = side == Side.Left ? frame.Left : side == Side.Right ? frame.Right - size.Width :
                frame.Left + (frame.Width - size.Width) / 2;
            int y = side == Side.Top ? frame.Top : side == Side.Bottom ? frame.Bottom - size.Height :
                frame.Top + (frame.Height - size.Height) / 2;
            return new Rectangle(x, y, size.Width, size.Height);
        }

        void ScheduleFold()
        {
            if (!Visible || !autoHide || folded || moving || Capture || Bounds.Contains(Cursor.Position) ||
                Nearest(Screen.FromRectangle(Bounds).WorkingArea) == Side.None)
                foldDelay.Stop();
            else if (!foldDelay.Enabled) foldDelay.Start();
        }

        void Fold(Rectangle work)
        {
            edge = Nearest(work);
            if (edge == Side.None) return;
            expanded = Bounds;
            if (edge == Side.Left) expanded.X = work.Left;
            if (edge == Side.Right) expanded.X = work.Right - expanded.Width;
            if (edge == Side.Top) expanded.Y = work.Top;
            if (edge == Side.Bottom) expanded.Y = work.Bottom - expanded.Height;
            folded = true;
            pulse.Stop();
            tip.RemoveAll();
            hover = pressed = null;
            SetFrame(Tab(expanded, edge));
            Invalidate();
        }

        void ExpandWire()
        {
            foldDelay.Stop();
            if (!folded) return;
            folded = false;
            SetFrame(expanded);
            pulse.Enabled = Visible && animated;
            Invalidate();
        }

        internal void RevealBird(string id)
        {
            int index = Array.FindIndex(birds, b => b.id == id);
            if (index < 0) return;
            ExpandWire();
            page = index / slots;
            if (Visible) HoverAt(PointToClient(Cursor.Position));
            ScheduleFold();
            Invalidate();
        }

        // Reserved commands begin with '/'. Monitor IDs are hashes, UUIDs or sample IDs.
        string Target(Point point)
        {
            if (folded || !ClientRectangle.Contains(point)) return null;
            int x = (int)(point.X / scale), y = (int)(point.Y / scale);
            if (x < Rail) return Pages > 1 && y > 31 ? "/prev" : "/drag";
            if (x >= WidthDip - Rail) return y < 32 ? "/hide" : Pages > 1 ? "/next" : "/drag";
            int i = page * slots + (x - Rail) / Slot;
            return i < birds.Length ? birds[i].id : "/drag";
        }

        string Description(string key)
        {
            switch (key)
            {
                case "/prev": return Board.T("Previous page", "上一页");
                case "/next": return Board.T("Next page", "下一页");
                case "/drag": return Board.T("Drag to move", "拖动以移动");
                case "/hide": return Board.T("Hide birds · reopen from the board", "隐藏小鸟，可在面板中重新开启");
            }
            Row r = birds.FirstOrDefault(b => b.id == key);
            if (r == null) return "";
            return Board.Code(r) + " · " + r.agent + (r.manual ? "" : " · " + Sources.Origin(r.origin)) +
                " · " + Board.Status(r) + " · " + Board.Timing(r) +
                (privateMode ? "" : "\n" + r.project + (String.IsNullOrEmpty(r.alias ?? r.label) ? "" : "  /  " + (r.alias ?? r.label))) +
                "\n" + Board.T("Click to select on the board", "点击定位面板中的会话");
        }

        void HoverAt(Point point)
        {
            string key = Target(point);
            if (key != hover)
            {
                hover = key;
                Cursor = hover == "/drag" ? Cursors.SizeAll : Cursors.Hand;
                Invalidate();
            }
            string description = key == null ? "" : Description(key);
            if (tip.GetToolTip(this) != description) tip.SetToolTip(this, description);
        }

        protected override void OnMouseEnter(EventArgs e)
        {
            base.OnMouseEnter(e);
            ExpandWire();
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            if (!moving) HoverAt(new Point(-1, -1));
            ScheduleFold();
        }
        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (e.Button != MouseButtons.Left) return;
            pressed = Target(e.Location);
            moving = pressed == "/drag";
            offset = e.Location;
            Capture = true;
        }
        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            if (moving && e.Button == MouseButtons.Left)
                Location = Point.Subtract(Cursor.Position, new Size(offset));
            else HoverAt(e.Location);
        }
        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            if (e.Button != MouseButtons.Left) return;
            Capture = moving = false;
            Bounds = Clamp(Bounds, Screen.FromRectangle(Bounds).WorkingArea);
            ScheduleFold();
            string key = pressed;
            pressed = null;
            if (key == null || key != Target(e.Location) || key == "/drag") return;
            if (key == "/hide") { hideWire(); return; }
            if (key == "/next" || key == "/prev")
            {
                page = (page + (key == "/next" ? 1 : -1) + Pages) % Pages;
                HoverAt(e.Location);
                Invalidate();
            }
            else pick(key);
        }

        static Color Plumage(string agent)
        {
            switch (agent)
            {
                case "Antigravity": return Color.FromArgb(255, 207, 99);
                case "Codex": return Color.FromArgb(40, 187, 160);
                case "Claude Code": return Color.FromArgb(242, 148, 100);
                case "OpenCode": return Color.FromArgb(150, 134, 233);
                case "ChatGPT Work": return Color.FromArgb(103, 169, 238);
                default: return Color.FromArgb(160, 225, 182);
            }
        }

        static void Dot(Graphics g, Color c, float x, float y, float w, float h)
        {
            using (var b = new SolidBrush(c)) g.FillEllipse(b, x, y, w, h);
        }

        void Caption(Graphics g, string value, Font font, Color color, int x, int y, int width)
        {
            using (var b = new SolidBrush(color))
                g.DrawString(value, font, b, new RectangleF(x - width/2f, y - 9, width, 18), center);
        }

        void DrawBird(Graphics g, Row row, int x, int index)
        {
            Color body = Plumage(row.agent), wing = Color.FromArgb(body.R*2/3, body.G*2/3, body.B*2/3);
            Color gold = Color.FromArgb(255, 192, 83), sign = Mist;
            bool waiting = row.state == "waiting", running = row.state == "running" && !row.stale;
            bool quiet = row.state == "quiet" || row.state == "recent" || row.stale;
            bool asking = waiting && !row.noted, finished = row.state == "done" || row.state == "unread";
            int phase = (tick + index * 17) % 90;
            float wave = animated ? (float)Math.Sin(phase * Math.PI / 15) : 0;
            float hop = animated && running && phase < 10 ? 6 * (float)Math.Sin(phase * Math.PI / 10) : 0;
            float shake = animated && row.state == "stopped" && phase < 10 ? 2 * (float)Math.Sin(phase * Math.PI / 2) : 0;
            var saved = g.Save();
            g.TranslateTransform(x + shake, 63 - hop);
            using (var legs = new Pen(gold, 2)) { g.DrawLine(legs, -5,-8,-5,0); g.DrawLine(legs, 4,-8,4,0); }
            if (running) g.RotateTransform(wave * 4);
            else if (asking) g.RotateTransform(wave * 5);
            else if (finished) g.RotateTransform(-3 + wave * 2);
            else if (quiet) g.TranslateTransform(0, 1.2f * wave);
            using (var tail = new SolidBrush(wing))
                g.FillPolygon(tail, new[] {new Point(-10,-8), new Point(-26,-16), new Point(-23,-6)});
            Dot(g, body, -19,-34,37,30);
            Dot(g, Color.FromArgb(246,255,249), -11,-25,28,20);
            Dot(g, body, -8,-43,27,26);
            using (var bill = new SolidBrush(gold))
                g.FillPolygon(bill, new[] {new Point(17,-32), new Point(26,-28), new Point(17,-25)});
            if (quiet || (animated && phase == 48))
            {
                using (var eyelid = new Pen(Ink, 2)) g.DrawArc(eyelid, 7,-35,6,5,0,180);
            }
            else Dot(g, Ink, 8,-35,5,5);
            g.TranslateTransform(-7,-20);
            g.RotateTransform(finished ? 28 + wave * 15 : asking ? -48 + wave * 16 : -20 + (running ? wave * 9 : 0));
            Dot(g, wing, -13,-5,23,13);
            g.Restore(saved);
            string glyph = "";
            switch (row.state)
            {
                case "waiting":
                    sign = row.noted ? Mist : gold;
                    glyph = row.noted ? "·" : Board.Approval(row) ? "!" : "?";
                    break;
                case "done": sign = Color.FromArgb(145, 206, 255); glyph = "✓"; break;
                case "unread": sign = Color.FromArgb(145, 206, 255); glyph = "•"; break;
                case "stopped": sign = Color.FromArgb(255, 133, 123); glyph = "×"; break;
                case "quiet": glyph = "z"; break;
                case "running": if (running) sign = Color.FromArgb(106, 231, 174); else glyph = "…"; break;
                default: glyph = "·"; break;
            }
            int y = asking ? 17 + (int)(2 * wave) : 17;
            int radius = running ? 5 : 9;
            Dot(g, sign, x-17-radius, y-radius, radius*2, radius*2);
            if (row.state == "recent")
                using (var hand = new Pen(Ink, 1.5f))
                {
                    g.DrawLine(hand, x-17, y-5, x-17, y);
                    g.DrawLine(hand, x-17, y, x-13, y+2);
                }
            else Caption(g, glyph, codeFont, Ink, x-17, y, 18);
            Caption(g, Board.Code(row), codeFont, hover == row.id || asking ? sign : Color.White, x, 77, Slot);
            if (!privateMode && !String.IsNullOrEmpty(row.@short))
                Caption(g, row.@short, nameFont, Color.FromArgb(214,236,231), x, 93, Slot-5);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
            g.ScaleTransform(scale, scale);
            if (folded)
            {
                int count = birds.Count(Board.Actionable);
                Color dot = count > 0 ? Color.FromArgb(255, 192, 83) : Mist;
                Dot(g, dot, 9, 11, 8, 8);
                Caption(g, birds.Length > 99 ? "99+" : birds.Length.ToString(), codeFont, Color.White, 33, 15, 30);
                return;
            }
            using (var line = new Pen(Stone, 2)) g.DrawLine(line, Rail-4,63,WidthDip-Rail+4,63);
            for (int i = 0; i < slots; ++i)
            {
                int j = page * slots + i;
                if (j < birds.Length) DrawBird(g, birds[j], Rail + Slot/2 + Slot*i, j);
            }
            for (int i = 0; i < 6; i++) Dot(g, Mist, 13 + 6*(i%2), 11 + 6*(i/2), 3, 3);
            Caption(g, "×", codeFont, Mist, WidthDip - 17, 18, Rail);
            if (Pages > 1)
            {
                Caption(g, "‹", codeFont, Color.White, 17, 49, Rail);
                Caption(g, "›", codeFont, Color.White, WidthDip - 17, 49, Rail);
                Caption(g, (page+1) + "/" + Pages, small, Mist, WidthDip - 17, 76, Rail);
            }
        }

        internal bool CheckPrivateMode(Row row)
        {
            string text = Description(row.id);
            return privateMode && text.Contains(Board.Code(row)) && !text.Contains(row.project) &&
                !text.Contains(row.label) && !text.Contains(row.@short);
        }

        internal bool CheckFold()
        {
            Rectangle original = Bounds;
            Fold(new Rectangle(original.Left, original.Top - 40, original.Width + 80, original.Height + 80));
            bool narrow = folded && Width < original.Width && Height < original.Height;
            ExpandWire();
            return narrow && !folded && Bounds == original;
        }

        internal bool CheckTargets(int expected)
        {
            if (birds.Length == 0 || birds.Length != expected) return false;
            using (var canvas = new Bitmap(Width, Height))
            using (var graphics = Graphics.FromImage(canvas))
            using (var paint = new PaintEventArgs(graphics, ClientRectangle))
                OnPaint(paint);
            int checkedBirds = 0;
            for (page = 0; page < Pages; ++page)
                for (int i = 0; i < slots && checkedBirds < birds.Length; ++i)
                {
                    var point = new Point(Px(Rail + Slot/2 + Slot*i), Px(44));
                    if (Target(point) != birds[checkedBirds++].id) return false;
                }
            RevealBird(birds[birds.Length - 1].id);
            bool last = page == Pages - 1;
            RevealBird(birds[0].id);
            return last && page == 0 && checkedBirds == birds.Length;
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing && !IsDisposed)
            {
                pulse.Dispose();
                foldDelay.Dispose();
                tip.Dispose();
                codeFont.Dispose();
                nameFont.Dispose();
                small.Dispose();
                center.Dispose();
            }
            base.Dispose(disposing);
        }
    }
}
