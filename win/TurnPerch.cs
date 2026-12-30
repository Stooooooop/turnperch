// C# 5, .NET Framework. All input discovery and state transitions live in monitor.cjs.
using System;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace TurnPerch
{
    public class Row
    {
        public string id, project, agent, label, state;
        public long at;
        public bool seen, manual, canOpen;
    }

    public class Snapshot
    {
        public int projects, totalProjects;
        public Row[] rows, alerts;
        public string[] warnings;
    }

    static class Engine
    {
        static readonly UTF8Encoding Utf8 = new UTF8Encoding(false);

        static string FindNode(string home)
        {
            string local = Path.Combine(home, "node.exe");
            if (File.Exists(local)) return local;
            foreach (string dir in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
            {
                string path = dir.Trim().Trim('"');
                if (!Path.IsPathRooted(path)) continue;
                string candidate = Path.Combine(path, "node.exe");
                if (File.Exists(candidate)) return candidate;
            }
            throw new FileNotFoundException();
        }

        public static Process Start(bool demo, bool skipWork = false)
        {
            string home = AppDomain.CurrentDomain.BaseDirectory;
            if (!File.Exists(Path.Combine(home, @"src\monitor.cjs"))) throw new FileNotFoundException();
            var info = new ProcessStartInfo {
                FileName = FindNode(home), WorkingDirectory = home,
                Arguments = @"--no-warnings src\monitor.cjs --watch" + (demo ? " --demo" : "") + (skipWork ? " --no-work" : ""),
                UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true,
                RedirectStandardOutput = true, StandardOutputEncoding = Utf8
            };
            // Keep global Node preload hooks out of the local session reader.
            foreach (string key in new[] { "NODE_OPTIONS", "NODE_PATH", "NODE_EXTRA_CA_CERTS" })
                info.EnvironmentVariables.Remove(key);
            return Process.Start(info);
        }

        public static void Send(Process p, object payload)
        {
            // The Framework StreamWriter uses the console code page. Send UTF-8 bytes directly.
            byte[] data = Utf8.GetBytes(new JavaScriptSerializer().Serialize(payload) + "\n");
            Stream input = p.StandardInput.BaseStream;
            input.Write(data, 0, data.Length);
            input.Flush();
        }

        public static Snapshot Decode(string line)
        {
            Snapshot data = new JavaScriptSerializer {MaxJsonLength = 8388608}.Deserialize<Snapshot>(line);
            if (data == null || data.rows == null || data.alerts == null || data.warnings == null)
                throw new InvalidDataException();
            return data;
        }

        public static void Stop(Process p)
        {
            if (p == null) return;
            try
            {
                p.StandardInput.Close();
                if (!p.WaitForExit(800)) p.Kill();
            }
            catch (InvalidOperationException) {}
            catch (System.ComponentModel.Win32Exception) {}
            catch (IOException) {}
            finally { p.Dispose(); }
        }
    }

    sealed class Board : Form
    {
        static readonly bool Chinese = CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "zh";
        static readonly Color Ink = Color.FromArgb(22, 44, 56), Teal = Color.FromArgb(0, 109, 95),
            Amber = Color.FromArgb(171, 74, 12), Muted = Color.FromArgb(82, 102, 115);
        static readonly string[] States = { "running", "waiting", "done", "stopped" };
        readonly NotifyIcon tray = new NotifyIcon();
        readonly Label counts = new Label(), info = new Label();
        readonly CheckBox trackingOnly = new CheckBox(), notify = new CheckBox();
        readonly TextBox project = new TextBox();
        readonly DataGridView grid = new DataGridView();
        readonly ComboBox nextState = new ComboBox();
        readonly Button ack, folder, remove, add;
        readonly ToolTip tips = new ToolTip();
        readonly bool demo, noWork;
        readonly uint wake;
        Process child;
        Snapshot data;
        Icon badge;
        string badgeKey, notice;
        bool leaving, rebuilding;

        [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr handle);
        static string T(string en, string zh) { return Chinese ? zh : en; }

        static string Warning(string message)
        {
            if (!Chinese) return message;
            return message
                .Replace("Cannot save local read marks", "无法保存本地查看记录")
                .Replace("Only the newest 150 log files were scanned", "仅扫描了最近的 150 个日志文件")
                .Replace("cannot read folder", "无法读取目录")
                .Replace("file unavailable", "文件不可用")
                .Replace("project names unavailable", "无法读取项目名称")
                .Replace("catalog unavailable or unsupported", "无法读取会话目录或格式尚未支持")
                .Replace("invalid records skipped", "已跳过无效记录")
                .Replace("unreadable, incomplete or oversized log", "日志不可读、尚未写完或超出大小限制");
        }

        static string State(string value)
        {
            switch (value)
            {
                case "waiting": return T("Needs input", "等待输入");
                case "running": return T("Running", "运行中");
                case "done": return T("Turn ended", "本轮结束");
                case "stopped": return T("Stopped", "已中止");
                case "unread": return T("Unread", "待查看");
                case "quiet": return T("Quiet", "暂无动静");
                default: return T("Recent", "近期活动");
            }
        }

        static string Age(long at)
        {
            if (at <= 0) return "—";
            long sec = Math.Max(0, DateTimeOffset.UtcNow.ToUnixTimeSeconds() - at / 1000);
            if (sec < 60) return T("now", "刚刚");
            if (sec < 3600) return sec / 60 + T("m ago", " 分钟前");
            if (sec < 86400) return sec / 3600 + T("h ago", " 小时前");
            return sec / 86400 + T("d ago", " 天前");
        }

        static bool Actionable(Row row)
        {
            return row.state == "waiting" || row.state == "done" ||
                row.state == "unread" || row.state == "stopped";
        }

        static bool Tracking(Row row) { return !row.seen && row.state != "recent"; }

        void ConfigureAlerts()
        {
            notify.Text = T("Desktop alerts", "桌面提醒");
            notify.Enabled = !demo;
            if (demo) return;
            string settings = Environment.GetEnvironmentVariable("TURNPERCH_HOME");
            if (String.IsNullOrEmpty(settings))
                settings = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".turnperch");
            string flag = Path.Combine(settings, "windows-alerts-enabled");
            notify.Checked = File.Exists(flag);
            notify.CheckedChanged += delegate {
                try
                {
                    if (notify.Checked)
                    {
                        Directory.CreateDirectory(settings);
                        using (File.Open(flag, FileMode.OpenOrCreate, FileAccess.Write)) {}
                    }
                    else File.Delete(flag);
                }
                catch (Exception)
                {
                    MessageBox.Show(this, T("This alert preference will apply only until you quit. Check your settings folder.",
                        "提醒设置仅在本次运行时生效，请检查设置目录。"), "TurnPerch");
                }
            };
        }

        static FlowLayoutPanel Bar()
        {
            return new FlowLayoutPanel {Dock = DockStyle.Fill, AutoSize = true, Margin = Padding.Empty};
        }

        static Button Make(FlowLayoutPanel bar, string title, EventHandler click, bool primary = false)
        {
            var b = new Button {Text = title, AutoSize = true, FlatStyle = FlatStyle.Flat,
                ForeColor = primary ? Color.White : Ink, BackColor = primary ? Teal : Color.White,
                Padding = new Padding(5, 3, 5, 3), Margin = new Padding(0, 5, 8, 5)};
            b.FlatAppearance.BorderColor = primary ? Teal : Color.FromArgb(199, 212, 215);
            b.Click += click;
            bar.Controls.Add(b);
            return b;
        }

        public Board(bool sample, uint wakeMessage, bool skipWork = false)
        {
            demo = sample;
            noWork = skipWork;
            wake = wakeMessage;
            SuspendLayout();
            AutoScaleDimensions = new SizeF(96, 96);
            AutoScaleMode = AutoScaleMode.Dpi;
            Font = new Font("Segoe UI", 10F);
            Text = "TurnPerch" + (demo ? T("  •  Sample data", "  •  演示数据") :
                noWork ? T("  •  Work disabled", "  •  已停用 Work") : "");
            StartPosition = FormStartPosition.CenterScreen;
            MinimumSize = new Size(680, 420);
            ClientSize = new Size(820, 480);
            BackColor = Color.FromArgb(245, 249, 248);
            ForeColor = Ink;
            KeyPreview = true;
            var root = new TableLayoutPanel {Dock = DockStyle.Fill, Padding = new Padding(16, 12, 16, 10),
                RowCount = 6, ColumnCount = 1};
            root.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            for (int i = 0; i < 6; ++i)
                root.RowStyles.Add(i == 2 ? new RowStyle(SizeType.Percent, 100) : new RowStyle(SizeType.AutoSize));
            Controls.Add(root);
            counts.AutoSize = true;
            counts.Font = new Font(Font.FontFamily, 14F, FontStyle.Bold);
            counts.Text = T("Checking local sessions…", "正在检查本机会话…");
            counts.Margin = new Padding(0, 0, 0, 6);
            root.Controls.Add(counts, 0, 0);
            var tools = Bar();
            root.Controls.Add(tools, 0, 1);
            Make(tools, T("Refresh", "刷新"), delegate { RefreshSource(); });
            trackingOnly.Text = T("Tracking only", "仅跟踪中");
            trackingOnly.Checked = true;
            trackingOnly.CheckedChanged += delegate { Render(); };
            ConfigureAlerts();
            foreach (var box in new[] {trackingOnly, notify})
            {
                box.AutoSize = true;
                box.Margin = new Padding(10, 11, 8, 6);
                tools.Controls.Add(box);
            }
            Make(tools, T("Hide to tray", "收起到托盘"), delegate { Hide(); });
            Make(tools, T("Quit", "退出"), delegate { Quit(); });

            grid.Dock = DockStyle.Fill;
            grid.Margin = new Padding(0, 6, 0, 6);
            grid.ReadOnly = true;
            grid.MultiSelect = grid.RowHeadersVisible = grid.AllowUserToAddRows = false;
            grid.AllowUserToDeleteRows = grid.AllowUserToResizeRows = false;
            grid.SelectionMode = DataGridViewSelectionMode.FullRowSelect;
            grid.BackgroundColor = Color.White;
            grid.BorderStyle = BorderStyle.None;
            grid.CellBorderStyle = DataGridViewCellBorderStyle.SingleHorizontal;
            grid.GridColor = BackColor;
            grid.EnableHeadersVisualStyles = false;
            grid.ColumnHeadersBorderStyle = DataGridViewHeaderBorderStyle.None;
            grid.ColumnHeadersHeight = 32;
            grid.ColumnHeadersDefaultCellStyle = new DataGridViewCellStyle {BackColor = Ink, ForeColor = Color.White,
                Padding = new Padding(6,0,0,0)};
            grid.DefaultCellStyle = new DataGridViewCellStyle {ForeColor = Ink, SelectionBackColor = Color.FromArgb(214, 239, 234),
                SelectionForeColor = Ink, Padding = new Padding(6, 0, 0, 0)};
            grid.RowTemplate.Height = 39;
            string[] heads = {T("Project","项目"), T("Status","状态"), T("Source","来源"), T("Session","会话"), T("Updated","最近活动")};
            int[] weights = {22, 20, 17, 27, 14};
            for (int i = 0; i < heads.Length; ++i)
                grid.Columns.Add(new DataGridViewTextBoxColumn {HeaderText = heads[i], FillWeight = weights[i],
                    AutoSizeMode = DataGridViewAutoSizeColumnMode.Fill, SortMode = DataGridViewColumnSortMode.NotSortable});
            grid.SelectionChanged += delegate { if (!rebuilding) UpdateButtons(); };
            root.Controls.Add(grid, 0, 2);
            var actions = Bar();
            root.Controls.Add(actions, 0, 3);
            ack = Make(actions, T("Mark reviewed", "标为已查看"), delegate { Act("ack"); }, true);
            tips.SetToolTip(ack, T("Clear this update here. Answer questions and approve requests in the agent.",
                "只清除本地待查看标记。请回到智能体回答问题或审批。"));
            folder = Make(actions, T("Open folder", "打开目录"), delegate { Act("open"); });
            nextState.DropDownStyle = ComboBoxStyle.DropDownList;
            nextState.Width = 134;
            nextState.AccessibleName = T("Manual status", "手动状态");
            nextState.Margin = new Padding(0, 9, 8, 4);
            nextState.Items.Add(T("Set status…", "更新状态…"));
            nextState.Items.AddRange(States.Select(State).ToArray());
            nextState.SelectedIndex = 0;
            nextState.SelectionChangeCommitted += delegate {
                int index = nextState.SelectedIndex;
                if (index > 0 && Selected != null && Selected.manual)
                    Send(new { action = "set", id = Selected.id, state = States[index - 1] });
                nextState.SelectedIndex = 0;
            };
            actions.Controls.Add(nextState);
            remove = Make(actions, T("Remove", "移除"), delegate { Act("remove"); });
            var manual = Bar();
            root.Controls.Add(manual, 0, 4);
            project.Width = 228;
            project.MaxLength = 60;
            project.AccessibleName = T("Manual project name", "手动项目名称");
            project.Margin = new Padding(0, 9, 8, 4);
            manual.Controls.Add(project);
            add = Make(manual, T("+ Track manually", "＋ 手动跟踪项目"), delegate { AddProject(); });
            project.KeyDown += delegate(object sender, KeyEventArgs e) {
                if (e.KeyCode == Keys.Enter) { e.SuppressKeyPress = true; AddProject(); }
            };
            info.AutoSize = false;
            info.AutoEllipsis = true;
            info.UseMnemonic = false;
            info.Dock = DockStyle.Fill;
            info.Height = 30;
            info.Cursor = Cursors.Hand;
            info.TextAlign = ContentAlignment.MiddleLeft;
            info.Click += delegate { if (!String.IsNullOrEmpty(notice)) MessageBox.Show(this, notice, Text); };
            root.Controls.Add(info, 0, 5);
            var menu = new ContextMenuStrip();
            menu.Items.Add(T("Show TurnPerch", "打开 TurnPerch"), null, delegate { Reveal(); });
            menu.Items.Add(T("Refresh", "刷新"), null, delegate { RefreshSource(); });
            menu.Items.Add(T("Quit", "退出"), null, delegate { Quit(); });
            tray.ContextMenuStrip = menu;
            tray.MouseClick += delegate(object sender, MouseEventArgs e) { if (e.Button == MouseButtons.Left) Reveal(); };
            tray.BalloonTipClicked += delegate { Reveal(); };
            SetBadge("·", Teal);
            tray.Text = "TurnPerch";
            KeyDown += delegate(object sender, KeyEventArgs e) {
                if (e.KeyCode == Keys.Escape) Hide();
                else if (e.Control && e.KeyCode == Keys.R) RefreshSource();
                else if (e.Control && e.KeyCode == Keys.N) project.Focus();
                else return;
                e.SuppressKeyPress = true;
            };
            UpdateButtons();
            ResumeLayout(true);
        }

        Row Selected { get { return grid.SelectedRows.Count == 0 ? null : grid.SelectedRows[0].Tag as Row; } }

        void UpdateButtons()
        {
            Row row = Selected;
            bool live = child != null && data != null;
            add.Enabled = project.Enabled = live;
            ack.Enabled = live && row != null && Actionable(row) && !row.seen;
            folder.Enabled = live && row != null && row.canOpen;
            nextState.Enabled = remove.Enabled = live && row != null && row.manual;
        }

        void SetBadge(string text, Color fill)
        {
            string key = text + fill.ToArgb();
            if (key == badgeKey) return;
            using (var bmp = new Bitmap(32, 32))
            using (var g = Graphics.FromImage(bmp))
            using (var brush = new SolidBrush(fill))
            using (var font = new Font("Segoe UI", text.Length > 2 ? 13 : 19, FontStyle.Bold, GraphicsUnit.Pixel))
            using (var format = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
            {
                g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
                g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
                g.FillEllipse(brush, 0, 0, 31, 31);
                g.DrawString(text, font, Brushes.White, new RectangleF(0, 0, 32, 31), format);
                IntPtr handle = bmp.GetHicon();
                Icon image;
                try { image = (Icon)System.Drawing.Icon.FromHandle(handle).Clone(); }
                finally { DestroyIcon(handle); }
                tray.Icon = Icon = image;
                if (badge != null) badge.Dispose();
                badge = image;
                badgeKey = key;
            }
        }

        void SetNotice(string message, bool warning)
        {
            notice = message;
            info.Text = message.Replace("\r", "").Replace("\n", "   ");
            info.ForeColor = warning ? Amber : Muted;
            tips.SetToolTip(info, message);
        }

        void Render()
        {
            if (data == null) return;
            Row[] tracked = data.rows.Where(Tracking).ToArray();
            int running = tracked.Count(r => r.state == "running");
            int pending = tracked.Count(Actionable);
            counts.Text = String.Format(T("{0} projects   /   {1} sessions   /   {2} running   /   {3} to review",
                "{0} 个项目   /   {1} 个会话   /   {2} 运行中   /   {3} 待查看"), data.projects, tracked.Length, running, pending);
            string tooltip = String.Format(T("TurnPerch · {0} projects · {1} running · {2} to review",
                "TurnPerch · {0} 项目 · {1} 运行中 · {2} 待查看"), data.projects, running, pending);
            tray.Text = tooltip.Substring(0, Math.Min(tooltip.Length, 63));
            SetBadge(data.projects > 99 ? "99+" : data.projects.ToString(), pending > 0 ? Amber : Teal);
            var visible = trackingOnly.Checked ? tracked : data.rows;
            string selected = Selected == null ? null : Selected.id;
            int top = grid.Visible ? grid.FirstDisplayedScrollingRowIndex : -1;
            rebuilding = true;
            try
            {
                bool changed = visible.Length != grid.Rows.Count ||
                    visible.Where((r, i) => ((Row)grid.Rows[i].Tag).id != r.id).Any();
                if (changed) grid.Rows.Clear();
                for (int i = 0; i < visible.Length; i++)
                {
                    Row r = visible[i];
                    string status = State(r.state) + (r.seen && Actionable(r) ? "  ✓" : "");
                    object[] fields = {r.project, status, r.manual ? T("Manual", "手动") : r.agent, r.label, Age(r.at)};
                    if (changed) grid.Rows.Add(fields);
                    var line = grid.Rows[i];
                    line.Tag = r;
                    if (!changed)
                        for (int j = 0; j < fields.Length; j++)
                            if (!Object.Equals(line.Cells[j].Value, fields[j])) line.Cells[j].Value = fields[j];
                    line.Cells[1].Style.ForeColor = Actionable(r) && !r.seen ? Amber : r.state == "running" ? Teal : Muted;
                    if (changed && r.id == selected) grid.CurrentCell = line.Cells[0];
                }
                if (changed && top > 0 && top < visible.Length && grid.Visible)
                    grid.FirstDisplayedScrollingRowIndex = top;
            }
            finally { rebuilding = false; }
            UpdateButtons();
            if (data.warnings.Length > 0) SetNotice(String.Join("\n", data.warnings.Select(Warning)), true);
            else if (visible.Length == 0)
                SetNotice(data.rows.Length == 0 ? T("No recent sessions. Start a local agent or add a project above.",
                    "没有近期会话。请启动本地智能体，或在上方手动添加项目。") :
                    T("Nothing to track. Uncheck Tracking only to see history.", "暂无跟踪会话，取消“仅跟踪中”可查看历史。"), false);
            else if (!trackingOnly.Checked)
                SetNotice(String.Format(T("Showing all {0} sessions across {1} projects. Counts above only include tracked sessions.",
                    "已显示全部 {0} 个会话，共 {1} 个项目。上方仅统计跟踪中的会话。"), data.rows.Length, data.totalProjects), false);
            else SetNotice(T("Quiet means no recent signal. Uncheck Tracking only to see reviewed and recent-only sessions.",
                "暂无动静表示近期没有信号。取消“仅跟踪中”可查看已读和状态未知的会话。"), false);
        }

        internal void Apply(Snapshot snapshot)
        {
            data = snapshot;
            Render();
            if (notify.Checked && data.alerts.Length > 0 && tray.Visible)
            {
                string text = data.alerts.Length == 1 ? State(data.alerts[0].state) :
                    String.Format(T("{0} sessions changed", "{0} 个会话有新状态"), data.alerts.Length);
                tray.ShowBalloonTip(5000, "TurnPerch", text + T(" · Click to review", " · 点击查看"), ToolTipIcon.Info);
            }
        }

        internal bool CheckDemo(int step)
        {
            if (!demo || notify.Enabled || notify.Checked || !trackingOnly.Checked) return false;
            int tracked = step == 1 || step == 2 ? 6 : 5;
            if (data.projects != tracked - 1 || grid.Rows.Count != tracked) return false;
            if (step != 3) return true;
            trackingOnly.Checked = false;
            bool revealed = grid.Rows.Count == 6;
            trackingOnly.Checked = true;
            return revealed && grid.Rows.Count == 5;
        }

        void Act(string action)
        {
            Row row = Selected;
            if (row != null) Send(new { action = action, id = row.id });
        }
        void AddProject()
        {
            string name = project.Text.Trim();
            if (name.Length > 0 && Send(new { action = "add", project = name })) project.Clear();
            project.Focus();
        }
        bool Send(object message)
        {
            if (child == null) return false;
            try { Engine.Send(child, message); return true; }
            catch (IOException) { Failed(); return false; }
            catch (InvalidOperationException) { Failed(); return false; }
        }

        void Failed()
        {
            Process failed = child;
            child = null;
            Engine.Stop(failed);
            data = null;
            grid.Rows.Clear();
            UpdateButtons();
            counts.Text = tray.Text = T("TurnPerch · Monitor offline", "TurnPerch · 监控已断开");
            SetBadge("!", Amber);
            SetNotice(T("Check node.exe (22.16+), src/monitor.cjs and the local .turnperch/state.json file, then click Refresh.",
                "请检查 node.exe (22.16+)、src/monitor.cjs 和本地 .turnperch/state.json 文件，然后点击刷新。"), true);
            if (!Visible && notify.Checked) tray.ShowBalloonTip(5000, Text, counts.Text, ToolTipIcon.Warning);
        }
        void RefreshSource()
        {
            if (child != null) { Send(new {action = "refresh"}); return; }
            try
            {
                child = Engine.Start(demo, noWork);
                child.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) {
                    if (!IsHandleCreated) return;
                    try
                    {
                        BeginInvoke((MethodInvoker)delegate {
                            if (leaving || sender != child) return;
                            if (e.Data == null) { Failed(); return; }
                            try { Apply(Engine.Decode(e.Data)); }
                            catch (Exception) { Failed(); }
                        });
                    }
                    catch (InvalidOperationException) { /* Closing window */ }
                };
                child.BeginOutputReadLine();
            }
            catch (Exception) { Failed(); }
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            tray.Visible = true;
            RefreshSource();
        }
        void Reveal() { Show(); WindowState = FormWindowState.Normal; Activate(); }
        void Quit() { leaving = true; Close(); }
        protected override void WndProc(ref Message m)
        {
            if (wake != 0 && m.Msg == wake) { Reveal(); return; }
            base.WndProc(ref m);
        }
        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            if (WindowState == FormWindowState.Minimized) Hide();
        }
        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (!leaving && e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; Hide(); }
            base.OnFormClosing(e);
        }
        protected override void Dispose(bool disposing)
        {
            if (disposing && !IsDisposed)
            {
                leaving = true;
                tray.Visible = false;
                tray.Dispose();
                tips.Dispose();
                Engine.Stop(child);
                child = null;
                if (badge != null) badge.Dispose();
            }
            base.Dispose(disposing);
        }
    }

    static class Program
    {
        [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterWindowMessage(string name);
        [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);

        static int Smoke()
        {
            Process p = null;
            try
            {
                p = Engine.Start(true);
                using (var form = new Board(true, 0))
                {
                    const string title = "CI · 测试";
                    var timer = Stopwatch.StartNew();
                    for (int i = 0; i < 5; )
                    {
                        var read = p.StandardOutput.ReadLineAsync();
                        if (!read.Wait(15000) || read.Result == null || timer.ElapsedMilliseconds > 30000) return 2;
                        Snapshot data = Engine.Decode(read.Result);
                        if (data.totalProjects < 1 || data.rows.Length == 0 ||
                            data.rows.Any(r => String.IsNullOrEmpty(r.id))) return 3;
                        form.Apply(data);
                        Row test = data.rows.FirstOrDefault(r => r.manual && r.project == title);
                        // A periodic snapshot may arrive before the requested change.
                        if (i == 1 && test == null || i == 2 && test != null && test.state == "running" ||
                            i == 3 && test != null && !test.seen || i == 4 && test != null) continue;
                        if (!form.CheckDemo(i)) return 9;
                        if (i == 0) Engine.Send(p, new {action = "add", project = title});
                        if (i == 1)
                        {
                            if (test == null || test.state != "running") return 5;
                            Engine.Send(p, new {action = "set", id = test.id, state = "done"});
                        }
                        if (i == 2)
                        {
                            if (test == null || test.state != "done" || test.seen) return 6;
                            Engine.Send(p, new {action = "ack", id = test.id});
                        }
                        if (i == 3)
                        {
                            if (test == null || !test.seen) return 7;
                            Engine.Send(p, new {action = "remove", id = test.id});
                        }
                        i++;
                    }
                }
                return 0;
            }
            catch (Exception) { return 4; }
            finally { Engine.Stop(p); }
        }

        [STAThread]
        public static int Main(string[] args)
        {
            SetProcessDPIAware();
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            if (args.Contains("--smoke")) return Smoke();
            bool demo = args.Contains("--demo");
            string name = demo ? "TurnPerch.Demo.1" : "TurnPerch.Live.1";
            bool first;
            using (var gate = new Mutex(true, @"Local\" + name, out first))
            {
                uint message = RegisterWindowMessage(name + ".Show");
                if (!first) { PostMessage((IntPtr)0xffff, message, IntPtr.Zero, IntPtr.Zero); return 0; }
                using (var form = new Board(demo, message, args.Contains("--no-work"))) Application.Run(form);
            }
            return 0;
        }
    }
}
