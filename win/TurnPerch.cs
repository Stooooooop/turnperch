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

[assembly: System.Reflection.AssemblyVersion("0.5.1.0")]
[assembly: System.Reflection.AssemblyFileVersion("0.5.1.0")]

namespace TurnPerch
{
    public class Row
    {
        public string id, project, agent, label, state, code, alias, origin, @short, waitKind;
        public long at, since;
        public bool seen, noted, tracked, manual, canOpen, estimated, stale;
        public bool? attention;
    }

    public class Snapshot
    {
        public int projects, totalProjects;
        public string restored;
        public Row[] rows, alerts;
        public string[] warnings;
        public Discovery discovery;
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
        readonly Label counts = new Label(), info = new Label(), guidance = new Label();
        readonly CheckBox trackingOnly = new CheckBox(), notify = new CheckBox();
        readonly CheckBox showBirds = new CheckBox(), motion = new CheckBox();
        readonly CheckBox privacy = new CheckBox(), compact = new CheckBox(), tuck = new CheckBox();
        readonly Wire wire;
        readonly System.Windows.Forms.Timer undoTimer = new System.Windows.Forms.Timer {Interval = 10000};
        readonly TextBox project = new TextBox();
        readonly DataGridView grid = new DataGridView();
        readonly ComboBox nextState = new ComboBox();
        readonly Button ack, undo, folder, remove, add, rename, sources, copy;
        readonly ToolStripMenuItem sourcesMenu;
        Sources sourceWindow;
        readonly ToolTip tips = new ToolTip();
        readonly bool demo, noWork;
        readonly uint wake;
        Process child;
        Snapshot data;
        Row lastReview;
        Icon badge;
        string badgeKey, notice, alertId;
        bool leaving, rebuilding, offeredSources;

        [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr handle);
        internal static string T(string en, string zh) { return Chinese ? zh : en; }

        static string Warning(string message)
        {
            if (!Chinese) return message;
            return message
                .Replace("Monitoring paused. Check sources.json and rescan", "监控已暂停，请检查 sources.json 后重新检测")
                .Replace("Cannot save local read marks", "无法保存本地查看记录")
                .Replace("Only the newest 150 log files were scanned", "仅扫描了最近的 150 个日志文件")
                .Replace("cannot read folder", "无法读取目录")
                .Replace("file unavailable", "文件不可用")
                .Replace("source unavailable", "无法读取监控来源")
                .Replace("project names unavailable", "无法读取项目名称")
                .Replace("catalog unavailable or unsupported", "无法读取会话目录或格式尚未支持")
                .Replace("runtime status unavailable", "暂时无法读取实时状态")
                .Replace("session names unavailable", "无法读取会话名称")
                .Replace("name index unavailable", "无法读取会话名称索引")
                .Replace("database busy, unavailable or unsupported", "数据库忙碌、无法读取或格式尚未支持")
                .Replace("activity details unavailable", "无法读取活动详情")
                .Replace("invalid or oversized message metadata", "消息元数据无效或超出大小限制")
                .Replace("scan limit reached", "达到扫描数量上限")
                .Replace("invalid records skipped", "已跳过无效记录")
                .Replace("unreadable, incomplete or oversized log", "日志不可读、尚未写完或超出大小限制");
        }

        internal static string State(string value)
        {
            switch (value)
            {
                case "waiting": return T("Needs input", "等你处理");
                case "running": return T("Running", "运行中");
                case "done": return T("Turn ended", "本轮结束");
                case "stopped": return T("Interrupted", "已中断");
                case "unread": return T("Unread", "待查看");
                case "quiet": return T("Quiet", "暂无动静");
                default: return T("Recent", "近期活动");
            }
        }

        internal static string Age(long at)
        {
            if (at <= 0) return "—";
            long sec = Math.Max(0, DateTimeOffset.UtcNow.ToUnixTimeSeconds() - at / 1000);
            if (sec < 60) return T("now", "刚刚");
            if (sec < 3600) return sec / 60 + T("m ago", " 分钟前");
            if (sec < 86400) return sec / 3600 + T("h ago", " 小时前");
            return sec / 86400 + T("d ago", " 天前");
        }

        internal static bool Approval(Row row) { return row.state == "waiting" && row.waitKind == "approval"; }
        internal static string Status(Row row)
        {
            string value = Approval(row) ? T("Approval", "等你授权") : State(row.state);
            if (row.noted) return value + T(" · muted", " · 已知晓");
            return value + (row.seen ? "  ✓" : "");
        }

        internal static string Timing(Row row)
        {
            if (row.stale) return T("Stale · ", "信号旧 · ") + Age(row.at);
            if (row.estimated || row.since <= 0) return T("Last · ", "信号 · ") + Age(row.at);
            if (row.state != "running" && row.state != "waiting") return Age(row.since);
            long sec = Math.Max(0, DateTimeOffset.UtcNow.ToUnixTimeSeconds() - row.since / 1000);
            if (sec < 60) return sec + T("s", " 秒");
            if (sec < 3600) return sec / 60 + T("m ", " 分 ") + sec % 60 + T("s", " 秒");
            return sec / 3600 + T("h ", " 小时 ") + sec / 60 % 60 + T("m", " 分");
        }

        internal static string Code(Row row)
        {
            if (!String.IsNullOrEmpty(row.code)) return row.code;
            return String.IsNullOrEmpty(row.id) ? "TP" : "#" + row.id.Substring(0, Math.Min(6, row.id.Length));
        }

        internal static bool Actionable(Row row)
        {
            return !row.seen && !row.noted && (row.attention ?? (row.state == "waiting" || row.state == "done" ||
                row.state == "unread" || row.state == "stopped"));
        }

        static int Priority(Row row)
        {
            if (!Actionable(row)) return 5;
            if (Approval(row)) return 0;
            return row.state == "waiting" ? 1 : row.state == "stopped" ? 2 : row.state == "unread" ? 3 : 4;
        }

        static Row[] PendingAlerts(Snapshot snapshot)
        {
            var ids = new System.Collections.Generic.HashSet<string>(snapshot.alerts.Select(a => a.id));
            return snapshot.rows.Where(r => ids.Contains(r.id) && Actionable(r)).OrderBy(Priority).ToArray();
        }

        static bool Tracking(Row row) { return !row.seen && (row.state != "recent" || row.tracked); }

        static string ReviewAction(Row row)
        {
            if (row == null) return null;
            if (row.noted || !Tracking(row)) return "restore";
            return Actionable(row) || row.state == "recent" ? "ack" : null;
        }

        // Undo only the same update, even if a newer turn reused the bird code.
        Row UndoTarget()
        {
            if (lastReview == null || data == null) return null;
            Row row = data.rows.FirstOrDefault(r => r.id == lastReview.id);
            if (row == null || row.state != lastReview.state || row.at != lastReview.at)
            {
                lastReview = null;
                return null;
            }
            return ReviewAction(row) == "restore" ? row : null;
        }

        void Review(Row row)
        {
            string action = ReviewAction(row);
            if (action == null || !Send(new { action = action, id = row.id })) return;
            if (action == "ack")
            {
                lastReview = row;
                undoTimer.Stop();
                undoTimer.Start();
            }
            else if (lastReview != null && lastReview.id == row.id) lastReview = null;
            UpdateButtons();
        }

        void Preference(CheckBox box, string name, bool defaultOn)
        {
            if (demo) { box.Checked = defaultOn; return; }
            string settings = Environment.GetEnvironmentVariable("TURNPERCH_HOME");
            if (String.IsNullOrEmpty(settings))
                settings = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".turnperch");
            string flag = Path.Combine(settings, "windows-" + name);
            box.Checked = File.Exists(flag) != defaultOn;
            box.CheckedChanged += delegate {
                try
                {
                    if (box.Checked != defaultOn)
                    {
                        Directory.CreateDirectory(settings);
                        using (File.Open(flag, FileMode.OpenOrCreate, FileAccess.Write)) {}
                    }
                    else File.Delete(flag);
                }
                catch (Exception)
                {
                    MessageBox.Show(this, T("This preference will apply only until you quit. Check your settings folder.",
                        "设置仅在本次运行时生效，请检查设置目录。"), "TurnPerch");
                }
            };
        }

        void ConfigurePreferences()
        {
            notify.Text = T("Desktop alerts", "桌面提醒");
            notify.Enabled = !demo;
            showBirds.Text = T("Birds", "悬浮小鸟");
            motion.Text = T("Motion", "动画");
            compact.Text = T("Attention only", "简洁视图");
            privacy.Text = T("Hide names", "隐私模式");
            tuck.Text = T("Auto-hide at edges", "靠边自动收起");
            Preference(notify, "alerts-enabled", false);
            Preference(showBirds, "birds-hidden", true);
            Preference(motion, "motion-disabled", true);
            Preference(privacy, "hide-names", false);
            Preference(compact, "attention-only", false);
            Preference(tuck, "auto-hide", false);
            motion.Enabled = compact.Enabled = tuck.Enabled = showBirds.Checked;
            showBirds.CheckedChanged += delegate { motion.Enabled = compact.Enabled = tuck.Enabled = showBirds.Checked; Render(); };
            motion.CheckedChanged += delegate { Render(); };
            compact.CheckedChanged += delegate { Render(); };
            tuck.CheckedChanged += delegate { Render(); };
            project.UseSystemPasswordChar = privacy.Checked;
            privacy.CheckedChanged += delegate {
                project.UseSystemPasswordChar = privacy.Checked;
                grid.ShowCellToolTips = !privacy.Checked;
                if (sourceWindow != null && !sourceWindow.IsDisposed && data != null)
                    sourceWindow.Apply(data.discovery, privacy.Checked);
                Render();
            };
            tips.SetToolTip(privacy, T("Hide project names, titles and nicknames on the board and wire.",
                "在面板和小鸟浮条上隐藏项目名称、标题和别名。"));
            tips.SetToolTip(compact, T("Show only unacknowledged requests, interruptions and updates on the wire. Keep the full list here.",
                "浮条只显示待处理、已中断和待查看的会话。面板保留完整列表。"));
            tips.SetToolTip(tuck, T("Drag the wire to a screen edge. Point at its tab to bring it back.",
                "拖到屏幕边缘后会自动收起。把光标移到标签上即可展开。"));
            tips.SetToolTip(showBirds, T("One bird per tracked session. Drag the dots to move the wire.",
                "每个跟踪中的会话对应一只小鸟。拖动左上方圆点可移动悬浮窗。"));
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
            wire = new Wire(SelectSession, delegate { showBirds.Checked = false; });
            SuspendLayout();
            AutoScaleDimensions = new SizeF(96, 96);
            AutoScaleMode = AutoScaleMode.Dpi;
            Font = new Font("Segoe UI", 10F);
            Text = "TurnPerch" + (demo ? T("  •  Sample data", "  •  演示数据") :
                noWork ? T("  •  Work disabled", "  •  已停用 Work") : "");
            StartPosition = FormStartPosition.CenterScreen;
            MinimumSize = new Size(750, 530);
            ClientSize = new Size(1020, 602);
            BackColor = Color.FromArgb(245, 249, 248);
            ForeColor = Ink;
            KeyPreview = true;
            var root = new TableLayoutPanel {Dock = DockStyle.Fill, Padding = new Padding(16, 12, 16, 10),
                RowCount = 7, ColumnCount = 1};
            root.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            for (int i = 0; i < root.RowCount; ++i)
                root.RowStyles.Add(i == 2 ? new RowStyle(SizeType.Percent, 100) : new RowStyle(SizeType.AutoSize));
            Controls.Add(root);
            counts.AutoSize = true;
            counts.Font = new Font(Font.FontFamily, 13F, FontStyle.Bold);
            counts.Text = T("Checking local sessions…", "正在检查本机会话…");
            counts.Margin = new Padding(0, 0, 0, 6);
            root.Controls.Add(counts, 0, 0);
            var tools = Bar();
            root.Controls.Add(tools, 0, 1);
            Make(tools, T("Refresh", "刷新"), delegate { RefreshSource(); });
            sources = Make(tools,T("Sources", "监控来源"),delegate { OpenSources(); });
            sources.Visible = !demo;
            tips.SetToolTip(sources,T("Choose which desktop apps, terminals and IDEs to monitor.",
                "勾选需要监控的客户端、终端和 IDE。"));
            trackingOnly.Text = T("Tracking only", "仅跟踪中");
            trackingOnly.Checked = true;
            trackingOnly.CheckedChanged += delegate { Render(); };
            ConfigurePreferences();
            foreach (var box in new[] {trackingOnly, notify, showBirds, motion, compact, tuck, privacy})
            {
                box.AutoSize = true;
                box.Margin = new Padding(8, 10, 8, 5);
                tools.Controls.Add(box);
                if (box == notify)
                {
                    Make(tools, T("Hide to tray", "收起到托盘"), delegate { Hide(); });
                    tools.SetFlowBreak(Make(tools, T("Quit", "退出"), delegate { Quit(); }), true);
                }
            }

            grid.Dock = DockStyle.Fill;
            grid.Margin = new Padding(0, 6, 0, 6);
            grid.ReadOnly = true;
            grid.ShowCellToolTips = !privacy.Checked;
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
            string[] heads = {T("Project","项目"), T("Status","状态"), T("Agent","智能体"), T("Bird","小鸟"), T("Session","会话"), T("Channel","来源"), T("Time","持续 / 更新")};
            int[] weights = {14, 17, 14, 8, 22, 10, 15};
            int[] minimums = {84, 143, 115, 68, 128, 90, 130};
            for (int i = 0; i < heads.Length; ++i)
                grid.Columns.Add(new DataGridViewTextBoxColumn {HeaderText = heads[i], FillWeight = weights[i], MinimumWidth = minimums[i],
                    AutoSizeMode = DataGridViewAutoSizeColumnMode.Fill, SortMode = DataGridViewColumnSortMode.NotSortable});
            grid.SelectionChanged += delegate { if (!rebuilding) UpdateButtons(); };
            root.Controls.Add(grid, 0, 2);
            guidance.Dock = DockStyle.Fill;
            guidance.Height = 28;
            guidance.TextAlign = ContentAlignment.MiddleLeft;
            guidance.AutoEllipsis = true;
            guidance.UseMnemonic = false;
            guidance.ForeColor = Teal;
            root.Controls.Add(guidance, 0, 3);
            var actions = Bar();
            root.Controls.Add(actions, 0, 4);
            ack = Make(actions, T("Mark reviewed", "标为已查看"), delegate { Review(Selected); }, true);
            copy = Make(actions, T("Copy title", "复制标题"), delegate { CopyTitle(); });
            tips.SetToolTip(copy, T("Copy the original session title for searching in your agent.", "复制原会话标题，便于回到智能体搜索。"));
            folder = Make(actions, T("Open folder", "打开目录"), delegate { Act("open"); });
            rename = Make(actions, T("Rename bird", "小鸟别名"), delegate { RenameBird(); });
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
            root.Controls.Add(manual, 0, 5);
            project.Width = 228;
            project.MaxLength = 60;
            project.AccessibleName = T("Manual project name", "手动项目名称");
            project.Margin = new Padding(0, 9, 8, 4);
            manual.Controls.Add(project);
            add = Make(manual, T("+ Track manually", "＋ 手动跟踪项目"), delegate { AddProject(); });
            undo = Make(manual, T("Undo", "撤销"), delegate { Review(UndoTarget()); });
            undo.ForeColor = Teal;
            undo.Visible = false;
            undoTimer.Tick += delegate {
                undoTimer.Stop();
                lastReview = null;
                UpdateButtons();
            };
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
            root.Controls.Add(info, 0, 6);
            var menu = new ContextMenuStrip();
            menu.Items.Add(T("Show TurnPerch", "打开 TurnPerch"), null, delegate { Reveal(); });
            foreach (var option in new[] {showBirds, compact, privacy, tuck})
            {
                var item = new ToolStripMenuItem(option.Text, null, delegate { option.Checked = !option.Checked; });
                menu.Items.Add(item);
                menu.Opening += delegate { item.Checked = option.Checked; item.Enabled = option.Enabled; };
            }
            sourcesMenu = new ToolStripMenuItem(T("Monitoring sources","监控来源"),null,delegate { OpenSources(); });
            if (!demo) menu.Items.Add(sourcesMenu);
            menu.Items.Add(T("Refresh", "刷新"), null, delegate { RefreshSource(); });
            menu.Items.Add(T("Quit", "退出"), null, delegate { Quit(); });
            tray.ContextMenuStrip = menu;
            tray.MouseClick += delegate(object sender, MouseEventArgs e) { if (e.Button == MouseButtons.Left) Reveal(); };
            tray.BalloonTipClicked += delegate {
                if (alertId == null) Reveal();
                else SelectSession(alertId);
            };
            SetBadge("·", Teal);
            tray.Text = "TurnPerch";
            KeyDown += delegate(object sender, KeyEventArgs e) {
                if (e.KeyCode == Keys.Escape) Hide();
                else if (e.Control && e.KeyCode == Keys.R) RefreshSource();
                else if (e.Control && e.KeyCode == Keys.M && sources.Enabled) OpenSources();
                else if (e.KeyData == (Keys.Control | Keys.Z) && !project.Focused && undo.Enabled) Review(UndoTarget());
                else if (e.Control && e.KeyCode == Keys.N) project.Focus();
                else if (e.KeyCode == Keys.F2 && rename.Enabled) RenameBird();
                else return;
                e.SuppressKeyPress = true;
            };
            UpdateButtons();
            ResumeLayout(true);
        }

        Row Selected { get { return grid.SelectedRows.Count == 0 ? null : grid.SelectedRows[0].Tag as Row; } }

        void OpenSources()
        {
            if (demo || data == null || data.discovery == null || child == null) return;
            Reveal();
            if (sourceWindow != null && !sourceWindow.IsDisposed)
            {
                sourceWindow.Activate();
                return;
            }
            sourceWindow = new Sources(Send, noWork);
            sourceWindow.Apply(data.discovery, privacy.Checked);
            sourceWindow.Show(this);
        }

        void RenameBird()
        {
            Row row = Selected;
            if (row == null || privacy.Checked) return;
            using (var dialog = new Form {Text = T("Local name for ", "本地别名 · ") + Code(row),
                StartPosition = FormStartPosition.CenterParent, ShowInTaskbar = false, Font = Font,
                FormBorderStyle = FormBorderStyle.FixedDialog, MinimizeBox = false, MaximizeBox = false,
                AutoScaleDimensions = new SizeF(96, 96), AutoScaleMode = AutoScaleMode.Dpi,
                ClientSize = new Size(396, 142)})
            {
                var hint = new Label {Left = 14, Top = 12, Width = 368, Height = 30, AutoEllipsis = true,
                    Text = T("Leave blank to restore the session title.", "留空即可恢复原会话标题。")};
                var input = new TextBox {Left = 14, Top = 46, Width = 368, MaxLength = 40, Text = row.alias ?? ""};
                var save = new Button {Left = 286, Top = 88, Width = 96, Height = 36, DialogResult = DialogResult.OK, Text = T("Save", "保存")};
                var cancel = new Button {Left = 180, Top = 88, Width = 96, Height = 36, DialogResult = DialogResult.Cancel, Text = T("Cancel", "取消")};
                dialog.Controls.AddRange(new Control[] {hint, input, cancel, save});
                dialog.AcceptButton = save;
                dialog.CancelButton = cancel;
                input.SelectAll();
                if (dialog.ShowDialog(this) == DialogResult.OK)
                    Send(new {action = "alias", id = row.id, alias = input.Text});
            }
        }

        void SelectSession(string id)
        {
            if (!Enabled) return;
            Reveal();
            Row row = data == null ? null : data.rows.FirstOrDefault(r => r.id == id);
            if (row == null)
            {
                grid.ClearSelection();
                guidance.Text = T("The selected session has left the local scan.", "所选会话已不在本次监控范围内。");
                return;
            }
            if (!Tracking(row)) trackingOnly.Checked = false;
            Highlight(id);
            grid.Focus();
        }

        static string OriginalTitle(Row row)
        {
            if (row == null) return null;
            if (row.manual) return row.project;
            return String.IsNullOrWhiteSpace(row.label) || row.label.StartsWith("#", StringComparison.Ordinal)
                && row.label.Length <= 8 ? null : row.label;
        }

        void CopyTitle()
        {
            string value = OriginalTitle(Selected);
            if (privacy.Checked || String.IsNullOrEmpty(value)) return;
            try
            {
                Clipboard.SetText(value);
                guidance.Text = T("Title copied. Search in the original agent to find this session.",
                    "标题已复制，可在原智能体中搜索该会话。");
            }
            catch (ExternalException)
            {
                guidance.Text = T("Clipboard unavailable. Please try again.", "剪贴板暂不可用，请重试。");
            }
        }

        string Guidance(Row row)
        {
            if (row == null) return "";
            string prefix = Code(row) + "   ·   ";
            if (row.manual) return prefix + T("Manual entry. Update the status here.", "手动记录，可在此更新状态。");
            string hint = row.noted ? T("Muted. Answer in the agent.", "已知晓，仍需在原会话回答。") :
                Approval(row) ? T("Review the request in the agent.", "请回原会话核对授权请求。") :
                row.state == "waiting" ? T("Answer in the agent.", "请回原会话回答。") :
                row.state == "done" ? T("Check the result before marking it reviewed.", "请先核实结果，再标为已查看。") :
                row.state == "stopped" ? T("Check why the turn stopped before retrying.", "请先检查中断原因再重试。") :
                row.stale ? T("No fresh signal. Verify progress before restarting.", "信号已过期，重启前请核实进度。") :
                row.state == "recent" ? T("Recent activity only. The outcome is unknown.", "只检测到近期活动，无法确认结果。") :
                T("Check the original session for details.", "请回原会话查看详情。");
            // The Windows host has no verified per-tab binding. Never switch
            // windows using a project name, a title or a foreground process.
            return prefix + hint + "  " + (privacy.Checked || String.IsNullOrEmpty(OriginalTitle(row)) ?
                T("Exact tab unavailable. Selected on this board.", "无法确认原窗口，已在此面板定位。") :
                T("Exact tab unavailable. Copy the title to search.", "无法确认原窗口，可复制标题搜索。"));
        }

        void Highlight(string id)
        {
            foreach (DataGridViewRow line in grid.Rows)
                if (((Row)line.Tag).id == id)
                {
                    grid.CurrentCell = line.Cells[3];
                    line.Selected = true;
                    return;
                }
        }

        void UpdateButtons()
        {
            Row row = Selected;
            bool live = child != null && data != null;
            add.Enabled = project.Enabled = live;
            sources.Enabled = sourcesMenu.Enabled = !demo && live && data.discovery != null;
            bool waiting = row != null && row.state == "waiting";
            string action = ReviewAction(row);
            ack.Text = action == "restore" ? (waiting ? T("Restore reminder", "恢复提醒") : T("Restore tracking", "恢复跟踪"))
                : waiting ? T("Acknowledge", "已知晓") : row != null && row.state == "recent"
                ? T("Move to history", "放回历史") : T("Mark reviewed", "标为已查看");
            ack.Enabled = live && action != null;
            tips.SetToolTip(ack, waiting ? T("Pending requests stay visible. Answer or approve them in the agent.",
                "待处理请求仍会保留，请回到智能体回答问题或审批。") :
                T("Only tracking changes. The original session keeps its status.", "只改变本机跟踪方式，保留原会话状态。"));
            Row target = UndoTarget();
            if (target != null)
                undo.Text = String.Format(T("Undo · {0} (Ctrl+Z)", "撤销 · {0} (Ctrl+Z)"), Code(target));
            undo.Enabled = undo.Visible = live && target != null;
            rename.Enabled = live && row != null && !privacy.Checked;
            copy.Enabled = !privacy.Checked && !String.IsNullOrEmpty(OriginalTitle(row));
            folder.Enabled = live && row != null && row.canOpen && !privacy.Checked;
            nextState.Enabled = remove.Enabled = live && row != null && row.manual;
            nextState.Visible = remove.Visible = row != null && row.manual;
            guidance.Text = Guidance(row);
            tips.SetToolTip(guidance, guidance.Text);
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
            int waiting = tracked.Count(r => Actionable(r) && r.state == "waiting");
            int ended = tracked.Count(r => Actionable(r) && r.state == "done");
            counts.Text = String.Format(T("{0} projects  /  {1} sessions  /  {2} running  /  {3} need input  /  {4} turns ended  /  {5} other updates",
                "{0} 个项目  /  {1} 个会话  /  {2} 运行中  /  {3} 等你处理  /  {4} 本轮结束  /  {5} 其他待查看"),
                data.projects, tracked.Length, running, waiting, ended, pending - waiting - ended);
            string tooltip = String.Format(T("TurnPerch · {0} sessions · {1} need input · {2} to review",
                "TurnPerch · {0} 会话 · {1} 等你处理 · {2} 待查看"), tracked.Length, waiting, pending - waiting);
            tray.Text = tooltip.Substring(0, Math.Min(tooltip.Length, 63));
            SetBadge(data.projects > 99 ? "99+" : data.projects.ToString(), pending > 0 ? Amber : Teal);
            var visible = (trackingOnly.Checked ? tracked : data.rows).OrderBy(Priority).ToArray();
            var birds = compact.Checked ? tracked.Where(Actionable).ToArray() : tracked;
            wire.Sync(birds, showBirds.Checked, motion.Checked, demo && wake == 0, privacy.Checked, tuck.Checked);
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
                    object[] fields = {privacy.Checked ? "•••" : r.project, Status(r), r.manual ? T("Manual", "手动") : r.agent,
                        Code(r), privacy.Checked ? "•••" : r.alias ?? r.label, r.manual ? "—" : Sources.Origin(r.origin), Timing(r)};
                    if (changed) grid.Rows.Add(fields);
                    var line = grid.Rows[i];
                    line.Tag = r;
                    if (!changed)
                        for (int j = 0; j < fields.Length; j++)
                            if (!Object.Equals(line.Cells[j].Value, fields[j])) line.Cells[j].Value = fields[j];
                    line.Cells[3].Style.ForeColor = Teal;
                    line.Cells[4].ToolTipText = privacy.Checked ? "" : r.label ?? "";
                    line.Cells[6].ToolTipText = T("Last signal · ", "最近信号 · ") + Age(r.at) +
                        (r.estimated ? T(" · Start time unavailable", " · 起始时间未知") : "");
                    line.Cells[1].ToolTipText = !Tracking(r) ? T("History · Select Restore tracking", "历史会话 · 可恢复跟踪") :
                        r.noted ? T("Acknowledged · Still needs input", "已知晓 · 仍需处理") : T("Tracking", "跟踪中");
                    line.Cells[1].Style.ForeColor = Actionable(r) ? Amber : r.state == "running" ? Teal : Muted;
                    if (changed && r.id == selected) grid.CurrentCell = line.Cells[0];
                }
                if (changed && top > 0 && top < visible.Length && grid.Visible)
                    grid.FirstDisplayedScrollingRowIndex = top;
            }
            finally { rebuilding = false; }
            UpdateButtons();
            if (data.discovery != null && data.discovery.sources != null)
            {
                int enabled = data.discovery.sources.Count(s => s.enabled && s.status != "disabled");
                int detected = data.discovery.sources.Count(s => s.enabled && s.status != "disabled" &&
                    s.paths != null && s.paths.Any(p => p.exists && !p.issue));
                sources.Text = String.Format(T("Sources {0}/{1}","监控来源 {0}/{1}"), detected, enabled);
                tips.SetToolTip(sources,String.Format(T("{0} of {1} enabled readers found local records or folders. Check clients and session counts.",
                    "已开启 {1} 种来源，其中 {0} 种找到本地位置。点击查看客户端和会话数量。"),detected, enabled));
            }
            if (data.warnings.Length > 0) SetNotice(String.Join("\n", data.warnings.Select(Warning)), true);
            else if (compact.Checked && showBirds.Checked && tracked.Length > 0 && birds.Length == 0)
                SetNotice(T("Nothing needs attention. Turn off Attention only to see all tracked birds.",
                    "暂无待处理会话。关闭「简洁视图」即可显示全部跟踪中的小鸟。"), false);
            else if (visible.Length == 0)
                SetNotice(data.rows.Length == 0 ? T("No recent sessions. Start a local agent or check Sources.",
                    "没有近期会话。请启动本地智能体，或点「监控来源」检查本地记录。") :
                    T("Nothing to track. Uncheck Tracking only to see history.", "暂无跟踪会话，取消“仅跟踪中”可查看历史。"), false);
            else if (!trackingOnly.Checked)
                SetNotice(String.Format(T("All {0} sessions in {1} projects. Select a history row and choose Restore tracking.",
                    "共 {1} 个项目、{0} 个会话。选中历史会话后可点「恢复跟踪」。"), data.rows.Length, data.totalProjects), false);
            else SetNotice(T("Quiet means no recent signal. Uncheck Tracking only to see reviewed and recent-only sessions.",
                "暂无动静表示近期没有信号。取消“仅跟踪中”可查看已读和状态未知的会话。"), false);
        }

        internal void Apply(Snapshot snapshot)
        {
            data = snapshot;
            Render();
            if (!String.IsNullOrEmpty(data.restored))
            {
                Highlight(data.restored);
                wire.RevealBird(data.restored);
            }
            if (sourceWindow != null && !sourceWindow.IsDisposed) sourceWindow.Apply(data.discovery, privacy.Checked);
            if (!demo && !offeredSources && data.discovery != null && data.discovery.onboarding)
            {
                // Dismissing the window must not bring it back on every poll.
                offeredSources = true;
                OpenSources();
            }
            if (notify.Checked && data.alerts.Length > 0 && tray.Visible)
            {
                Row[] alerts = PendingAlerts(data);
                if (alerts.Length == 0) return;
                Row first = alerts[0];
                alertId = first.id;
                string text = Code(first) + " · " + Status(first);
                if (alerts.Length > 1) text += String.Format(T(" · +{0} more", " · 另有 {0} 项"), alerts.Length - 1);
                tray.ShowBalloonTip(5000, "TurnPerch", text + T(" · Click to review", " · 点击查看"),
                    Approval(first) ? ToolTipIcon.Warning : ToolTipIcon.Info);
            }
        }

        internal bool CheckDemo(int step)
        {
            if (!demo || notify.Enabled || notify.Checked || !trackingOnly.Checked) return false;
            int tracked = step == 1 || step == 2 || step == 4 || step == 6 ? 7 : 6;
            if (data.projects != tracked - 2 || grid.Rows.Count != tracked || !wire.CheckTargets(tracked)) return false;
            if (data.rows.Any(r => String.IsNullOrEmpty(r.code)) ||
                data.rows.Select(r => r.code).Distinct().Count() != data.rows.Length) return false;
            if (data.restored != null && (Selected == null || Selected.id != data.restored)) return false;
            if (step == 0)
            {
                if (!CheckDisplayOptions()) return false;
                var recent = new Row {state = "recent"};
                if (Tracking(recent) || ReviewAction(recent) != "restore") return false;
                recent.tracked = true;
                if (!Tracking(recent) || Actionable(recent) || ReviewAction(recent) != "ack") return false;
                Row[] many = Enumerable.Range(0, 21).Select(i => new Row {id = "test" + i, code = "CX" + (i+1),
                    agent = "Codex", project = "Atlas", state = "running"}).ToArray();
                wire.Sync(many, true, false, true);
                if (!wire.CheckTargets(many.Length)) return false;
                wire.Sync(data.rows, true, false, true);
            }
            if (step != 3 && step != 5) return true;
            trackingOnly.Checked = false;
            bool revealed = grid.Rows.Count == 7 && wire.CheckTargets(6);
            trackingOnly.Checked = true;
            return revealed && grid.Rows.Count == 6;
        }

        bool CheckDisplayOptions()
        {
            var sample = data.rows.First(r => r.id == "sample2");
            if (String.IsNullOrEmpty(sample.@short) || sample.since <= 0 ||
                !data.rows.Any(r => r.state == "quiet" && r.stale)) return false;
            var approval = new Row {id = "a", state = "waiting", waitKind = "approval"};
            var muted = new Row {id = "m", state = "waiting", noted = true};
            var ended = new Row {id = "d", state = "done"};
            var question = new Row {id = "q", state = "waiting"};
            var group = new[] {ended, muted, question, approval};
            if (!PendingAlerts(new Snapshot {rows = group, alerts = group})
                .SequenceEqual(new[] {approval, question, ended})) return false;
            if (ReviewAction(muted) != "restore" || Actionable(muted)) return false;
            var estimated = new Row {state = "running", at = sample.at, since = sample.at, estimated = true};
            if (!Timing(estimated).StartsWith(T("Last · ", "信号 · "), StringComparison.Ordinal)) return false;
            Highlight(sample.id);
            privacy.Checked = true;
            if (copy.Enabled || !wire.CheckPrivateMode(sample) ||
                grid.Rows.Cast<DataGridViewRow>().Any(r => (string)r.Cells[0].Value != "•••" ||
                    (string)r.Cells[4].Value != "•••" || r.Cells[4].ToolTipText.Length != 0)) return false;
            privacy.Checked = false;
            compact.Checked = true;
            if (grid.Rows.Count != 6 || !wire.CheckTargets(2)) return false;
            compact.Checked = false;
            return wire.CheckTargets(6) && wire.CheckFold();
        }

        // Use the same row selection and review commands as the live board.
        // The smoke runner owns the process and reads its snapshots synchronously.
        internal bool CheckReview(Process process, Row row, string action, bool quick = false)
        {
            if (!demo || row == null) return false;
            child = process;
            try
            {
                if (!quick)
                {
                    trackingOnly.Checked = Tracking(row);
                    Highlight(row.id);
                }
                UpdateButtons();
                Row target = quick ? UndoTarget() : Selected;
                if (!(quick ? undo.Enabled : ack.Enabled) || target == null || target.id != row.id ||
                    ReviewAction(target) != action) return false;
                Review(target);
                return child != null;
            }
            finally { child = null; trackingOnly.Checked = true; }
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
            alertId = null;
            lastReview = null;
            if (sourceWindow != null && !sourceWindow.IsDisposed) sourceWindow.Close();
            wire.Sync(new Row[0], false, false);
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
                if (sourceWindow != null) sourceWindow.Dispose();
                if (demo) sourcesMenu.Dispose();
                undoTimer.Dispose();
                wire.Dispose();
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
                if (!Sources.Check()) return 12;
                p = Engine.Start(true);
                using (var form = new Board(true, 0))
                {
                    const string title = "CI · 测试";
                    var timer = Stopwatch.StartNew();
                    for (int i = 0; i < 11; )
                    {
                        var read = p.StandardOutput.ReadLineAsync();
                        if (!read.Wait(15000) || read.Result == null || timer.ElapsedMilliseconds > 30000) return 2;
                        Snapshot data = Engine.Decode(read.Result);
                        if (data.totalProjects < 1 || data.rows.Length == 0 ||
                            data.rows.Any(r => String.IsNullOrEmpty(r.id))) return 3;
                        form.Apply(data);
                        Row test = data.rows.FirstOrDefault(r => r.manual && r.project == title);
                        Row second = data.rows.FirstOrDefault(r => r.id == "sample5");
                        Row first = data.rows.FirstOrDefault(r => r.id == "sample2");
                        Row request = data.rows.FirstOrDefault(r => r.id == "sample0");
                        if (first == null || second == null || request == null || first.agent != second.agent ||
                            first.project != second.project || first.code == second.code || first.origin != "terminal" ||
                            second.origin != "desktop" || !String.IsNullOrEmpty(first.alias)) return 10;
                        // A periodic snapshot may arrive before the requested change.
                        if (i == 1 && test == null || i == 2 && test != null && test.state == "running" ||
                            (i == 3 || i == 5) && test != null && !test.seen ||
                            (i == 4 || i == 6) && test != null && test.seen || i == 7 && test != null ||
                            i == 8 && second.alias != title || i == 9 && !request.noted || i == 10 && request.noted) continue;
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
                            if (!form.CheckReview(p, test, "ack")) return 13;
                        }
                        if (i == 3 || i == 5)
                        {
                            if (test == null || !test.seen) return 7;
                            if (!form.CheckReview(p, test, "restore", i == 3)) return 14;
                        }
                        if (i == 4 || i == 6)
                        {
                            if (test == null || test.state != "done" || data.restored != test.id) return 15;
                            if (i == 4 && !form.CheckReview(p, test, "ack")) return 16;
                            if (i == 6) Engine.Send(p, new {action = "remove", id = test.id});
                        }
                        if (i == 7) Engine.Send(p, new {action = "alias", id = second.id, alias = title});
                        if (i == 8 && !form.CheckReview(p, request, "ack")) return 17;
                        if (i >= 9 && (request.seen || request.state != "waiting" || second.alias != title)) return 11;
                        if (i == 9 && !form.CheckReview(p, request, "restore")) return 18;
                        if (i == 10 && data.restored != request.id) return 19;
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
