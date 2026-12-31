// C# 5, .NET Framework. The monitor owns validation, deduplication and persistence.
// Only user-selected paths travel to the monitor. Snapshots carry labels and IDs.
using System;
using System.Drawing;
using System.Linq;
using System.Windows.Forms;

namespace TurnPerch
{
    public class Discovery
    {
        public SourceInfo[] sources;
        public ClientInfo[] clients;
        public string error;
        public bool onboarding;
    }
    public class SourceInfo
    {
        public string key, name, status;
        public bool enabled, locked;
        public int sessions, active, terminal, desktop, ide, unknown;
        public SourcePath[] paths;
        public SourceChannel[] channels;
    }
    public class SourceChannel
    {
        public string origin;
        public bool enabled, detected;
        public int sessions, active;
    }
    public class SourcePath
    {
        public string id, label;
        public bool auto, exists, issue;
    }
    public class ClientInfo
    {
        public string name, kind;
        public bool supported;
    }

    sealed class Sources : Form
    {
        readonly Func<object, bool> send;
        readonly bool noWork;
        readonly DataGridView table = new DataGridView();
        readonly ListBox paths = new ListBox {Dock = DockStyle.Fill, IntegralHeight = false, HorizontalScrollbar = true};
        readonly Label heading = Caption(), note = Caption(), issue = Caption();
        readonly TextBox clients = new TextBox {Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical,
            BorderStyle = BorderStyle.None, Dock = DockStyle.Fill, BackColor = Color.FromArgb(245, 249, 248)};
        readonly Button toggle, addFolder, addDatabase, remove, done;
        readonly Label lead = Caption();
        static readonly string[] Origins = {"terminal", "desktop", "ide", "unknown"};
        const int FirstChannel = 4;
        bool loading, privateMode, onboarding, confirming;
        SourcePath[] locations = new SourcePath[0];
        static readonly Color Teal = Color.FromArgb(0,109,95), Amber = Color.FromArgb(157,72,14);
        static string T(string en, string zh) { return Board.T(en, zh); }

        internal static string Origin(string kind)
        {
            switch (kind)
            {
                case "terminal": return T("Terminal", "终端");
                case "desktop": return T("Desktop", "客户端");
                case "ide": return "IDE";
                default: return T("Unknown", "未知");
            }
        }
        static string Status(string value)
        {
            switch (value)
            {
                case "ready": return T("Reading sessions", "已识别会话");
                case "idle": return T("No recent sessions", "暂无近期会话");
                case "warning": return T("Check access", "请检查来源");
                case "disabled": return T("Off", "已关闭");
                case "missing": return T("No records found", "未找到记录");
                default: return T("Unknown", "未知");
            }
        }
        static string Failure(string code)
        {
            switch (code)
            {
                case "duplicate": return T("Already monitored. Select a different location.", "该位置已在监控范围内。");
                case "save": return T("Could not save. Check write access to your TurnPerch settings.", "设置保存失败，请检查 TurnPerch 设置目录的写入权限。");
                case "limit": return T("Location limit reached. Remove an unused entry first.", "已达到数量上限，请先移除不用的位置。");
                case "unreadable": return T("This location could not be read. Check local access.", "读取失败，请检查本地访问权限。");
                default: return T("Select a local folder or database that matches the selected reader.", "请选择与当前来源匹配的本地目录或数据库。");
            }
        }
        static Label Caption()
        {
            return new Label {Dock = DockStyle.Fill, AutoSize = true, UseMnemonic = false,
                Margin = new Padding(0, 5, 0, 5), TextAlign = ContentAlignment.MiddleLeft};
        }
        static Button Command(FlowLayoutPanel bar, string text, EventHandler action)
        {
            var button = new Button {Text = text, AutoSize = true, FlatStyle = FlatStyle.Flat,
                Padding = new Padding(4,3,4,3), Margin = new Padding(0,4,8,4), BackColor = Color.White};
            button.FlatAppearance.BorderColor = Color.FromArgb(199,212,215);
            button.Click += action;
            bar.Controls.Add(button);
            return button;
        }
        SourceInfo Selected
        {
            get { return table.CurrentRow == null ? null : table.CurrentRow.Tag as SourceInfo; }
        }
        SourcePath LocationChoice
        {
            get { return paths.SelectedIndex < 0 || paths.SelectedIndex >= locations.Length ? null : locations[paths.SelectedIndex]; }
        }
        public Sources(Func<object, bool> submit, bool skipWork)
        {
            send = submit;
            noWork = skipWork;
            Text = T("TurnPerch · Monitoring sources", "TurnPerch · 监控来源");
            StartPosition = FormStartPosition.CenterParent;
            AutoScaleDimensions = new SizeF(96,96);
            AutoScaleMode = AutoScaleMode.Dpi;
            ShowInTaskbar = false;
            MinimizeBox = false;
            Font = new Font("Segoe UI",10F);
            MinimumSize = new Size(718,578);
            ClientSize = new Size(855,645);
            BackColor = clients.BackColor;
            ForeColor = Color.FromArgb(22,44,56);
            var layout = new TableLayoutPanel {Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 9,
                Padding = new Padding(16,10,16,10), AutoScroll = true};
            layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100));
            for(int i = 0; i < layout.RowCount; i++)
                layout.RowStyles.Add(i == 1 ? new RowStyle(SizeType.Absolute,207) :
                    i == 3 ? new RowStyle(SizeType.Percent,100) :
                    i == 6 ? new RowStyle(SizeType.Absolute,62) : new RowStyle(SizeType.AutoSize));
            Controls.Add(layout);
            layout.Controls.Add(lead,0,0);
            layout.Controls.Add(table,0,1);
            table.Dock = DockStyle.Fill;
            table.ReadOnly = true;
            table.AllowUserToAddRows = table.AllowUserToDeleteRows = table.RowHeadersVisible =
                table.MultiSelect = table.AllowUserToResizeRows = false;
            table.SelectionMode = DataGridViewSelectionMode.FullRowSelect;
            table.BorderStyle = BorderStyle.None;
            table.BackgroundColor = Color.White;
            table.GridColor = BackColor;
            table.RowTemplate.Height = 33;
            table.ColumnHeadersHeight = 29;
            table.EnableHeadersVisualStyles = false;
            table.ColumnHeadersDefaultCellStyle.BackColor = ForeColor;
            table.ColumnHeadersDefaultCellStyle.ForeColor = Color.White;
            table.DefaultCellStyle.SelectionBackColor = Color.FromArgb(214,239,234);
            table.DefaultCellStyle.SelectionForeColor = ForeColor;
            string[] headers = {T("Source","监控来源"), T("Reader","读取状态"), T("Total","会话"), T("Running","运行中"),
                Origin("terminal"), Origin("desktop"), "IDE", Origin("unknown")};
            int[] widths = {19,23,8,11,11,11,7,10};
            for(int i=0; i<headers.Length; i++)
            {
                DataGridViewColumn column = i < FirstChannel ? (DataGridViewColumn)new DataGridViewTextBoxColumn() :
                    new DataGridViewCheckBoxColumn {FlatStyle = FlatStyle.Standard};
                column.HeaderText = headers[i];
                column.FillWeight = widths[i];
                column.AutoSizeMode = DataGridViewAutoSizeColumnMode.Fill;
                column.SortMode = DataGridViewColumnSortMode.NotSortable;
                table.Columns.Add(column);
            }
            // Leave the grid read-only. A checkbox changes only after the
            // engine acknowledges that the preference was saved.
            table.CellClick += delegate(object sender, DataGridViewCellEventArgs e) {
                if (!loading && e.RowIndex >= 0 && e.ColumnIndex >= FirstChannel)
                    ToggleChannel(table.Rows[e.RowIndex].Tag as SourceInfo, Origins[e.ColumnIndex - FirstChannel]);
            };
            table.SelectionChanged += delegate { if (!loading) Locations(); };
            heading.ForeColor = Teal;
            paths.MinimumSize = new Size(0,64);
            paths.AccessibleName = T("Monitored locations","已添加的监控位置");
            layout.Controls.Add(heading,0,2);
            layout.Controls.Add(paths,0,3);
            var commands = new FlowLayoutPanel {AutoSize = true, Dock = DockStyle.Fill, Margin = Padding.Empty};
            layout.Controls.Add(commands,0,4);
            toggle = Command(commands,T("Disable","关闭此来源"), delegate { ToggleSource(); });
            addFolder = Command(commands,T("Add folder…","添加目录…"), delegate { PickFolder(); });
            addDatabase = Command(commands,T("Add database…","添加数据库…"), delegate { PickDatabase(); });
            remove = Command(commands,T("Remove location","移除位置"),delegate { RemoveLocation(); });
            remove.Enabled = false;
            paths.SelectedIndexChanged += delegate { UpdateRemove(); };
            var apps = Caption();
            apps.Text = T("Detected tools · Sessions appear when local records are available.",
                "本机检测结果 · 工具写入可识别的本地记录后才会显示会话。");
            clients.AccessibleName = apps.Text;
            layout.Controls.Add(apps,0,5);
            layout.Controls.Add(clients,0,6);
            issue.ForeColor = Amber;
            issue.Visible = false;
            note.ForeColor = Color.FromArgb(72,93,106);
            note.Text = T("Totals cover the last 24 hours. Hover over a check box for details. Removing a location keeps your files.",
                "会话数统计最近 24 小时。将鼠标放在勾选框上可查看详情。移除位置不会删除文件。");
            var messages = new TableLayoutPanel {RowCount = 2,ColumnCount = 1,AutoSize = true,Dock = DockStyle.Fill,Margin = Padding.Empty};
            messages.Controls.Add(note,0,0);
            messages.Controls.Add(issue,0,1);
            layout.Controls.Add(messages,0,7);
            var footer = new FlowLayoutPanel {AutoSize = true,Dock = DockStyle.Fill,FlowDirection = FlowDirection.RightToLeft,Margin = Padding.Empty};
            layout.Controls.Add(footer,0,8);
            done = Command(footer,T("Done","完成"),delegate { Finish(); });
            done.BackColor = Teal;
            done.ForeColor = Color.White;
            Command(footer,T("Scan again","重新检测"),delegate { Submit(new {action = "refresh"}); });
        }
        void Finish()
        {
            if (!onboarding) { Close(); return; }
            if (confirming) return;
            confirming = true;
            done.Enabled = false;
            Submit(new {action = "sourceConfirm"});
        }
        void Submit(object request)
        {
            issue.Visible = false;
            if (!send(request) && !IsDisposed)
            {
                confirming = false;
                done.Enabled = true;
                issue.Text = T("Monitor offline. Refresh the board first.", "监控已断开，请先刷新主面板。");
                issue.Visible = true;
            }
        }
        bool Locked(SourceInfo source)
        {
            return source.locked || (noWork && source.key == "work");
        }
        static SourceChannel Channel(SourceInfo source, string origin)
        {
            return source.channels == null ? null : source.channels.FirstOrDefault(c => c.origin == origin);
        }
        void ToggleChannel(SourceInfo source, string origin)
        {
            if (source == null || !source.enabled || Locked(source) || confirming) return;
            SourceChannel channel = Channel(source, origin);
            if (channel != null) Submit(new {action = "sourceChannel", key = source.key, origin = origin, enabled = !channel.enabled});
        }
        void ToggleSource()
        {
            SourceInfo source = Selected;
            if (source != null && !Locked(source) && !confirming)
                Submit(new {action = "sourceToggle", key = source.key, enabled = !source.enabled});
        }
        void PickFolder()
        {
            SourceInfo source = Selected;
            if (source == null || source.key == "antigravity" || Locked(source) || !source.enabled) return;
            using (var picker = new FolderBrowserDialog {ShowNewFolderButton = false, Description = source.name + " · " + Hint(source.key)})
                if (picker.ShowDialog(this) == DialogResult.OK)
                    Submit(new {action = "sourceAdd", key = source.key, path = picker.SelectedPath});
        }
        void PickDatabase()
        {
            SourceInfo source = Selected;
            if (source == null || (source.key != "opencode" && source.key != "work")) return;
            using (var picker = new OpenFileDialog {CheckFileExists = true,Multiselect = false,RestoreDirectory = true,
                Filter = source.key == "work" ? "Work|codex.db" : "OpenCode|*.db;*.sqlite;*.sqlite3"})
                if (picker.ShowDialog(this) == DialogResult.OK)
                    Submit(new {action = "sourceAdd", key = source.key, path = picker.FileName});
        }
        void RemoveLocation()
        {
            SourceInfo source = Selected;
            SourcePath item = LocationChoice;
            if (source != null && item != null && !item.auto)
                Submit(new {action = "sourceRemove", key = source.key, id = item.id});
        }
        void UpdateRemove()
        {
            SourcePath item = LocationChoice;
            remove.Enabled = item != null && !item.auto && Selected != null && !Locked(Selected) && Selected.key != "antigravity";
        }
        static string Hint(string key)
        {
            switch (key)
            {
                case "codex": return T("Codex home, sessions or JSONL folder", "Codex 根目录、sessions 或 JSONL 日志目录");
                case "claude": return T("Claude home, projects, JSONL folder or claude-code-sessions", "Claude 根目录、projects、JSONL 日志目录或 claude-code-sessions");
                case "work": return T("Codex home, sqlite or codex.db", "Codex 根目录、sqlite 或 codex.db");
                case "antigravity": return T("Automatic local indexes only", "仅使用自动检测到的本地索引");
                default: return T("OpenCode data folder, .db, .sqlite or .sqlite3", "OpenCode 数据目录、.db、.sqlite 或 .sqlite3");
            }
        }
        void Locations()
        {
            SourceInfo source = Selected;
            if (source == null) return;
            bool locked = Locked(source);
            bool database = source.key == "opencode" || source.key == "work";
            string key = LocationChoice == null ? null : LocationChoice.id;
            heading.Text = source.name + "   ·   " + (locked ? T("Disabled by --no-work", "启动参数 --no-work 已停用此来源") : Hint(source.key));
            toggle.Text = source.enabled ? T("Disable source","关闭此来源") : T("Enable source","开启此来源");
            toggle.Enabled = !locked;
            addFolder.Enabled = addDatabase.Enabled = !locked && source.enabled;
            addFolder.Visible = remove.Visible = source.key != "antigravity";
            addDatabase.Visible = database;
            var entries = source.paths ?? new SourcePath[0];
            var captions = entries.Select(item =>
                (item.auto ? T("Automatic","自动") : T("Added","手动")) + "   ·   " +
                (source.status == "disabled" ? T("Off", "已关闭") : item.issue ? T("Check access", "请检查") :
                item.exists ? T("Found","已发现") : T("Missing","未找到")) + "   ·   " +
                (privateMode && !item.auto ? "••• " + item.id.Substring(0, Math.Min(5, item.id.Length)) : item.label)).ToArray();
            if(!paths.Items.Cast<string>().SequenceEqual(captions))
            {
                paths.BeginUpdate();
                paths.Items.Clear();
                paths.Items.AddRange(captions);
                paths.EndUpdate();
            }
            locations = entries;
            paths.SelectedIndex = Array.FindIndex(locations,item => item.id == key);
            UpdateRemove();
        }
        void ShowChannel(DataGridViewRow row, SourceInfo source, int index)
        {
            string origin = Origins[index];
            SourceChannel channel = Channel(source, origin);
            int column = FirstChannel + index;
            DataGridViewCell cell = row.Cells[column];
            if (channel == null)
            {
                if (!(cell is DataGridViewTextBoxCell))
                    row.Cells[column] = cell = new DataGridViewTextBoxCell {ValueType = typeof(string), Value = "—"};
                cell.Style.Alignment = DataGridViewContentAlignment.MiddleCenter;
                cell.ToolTipText = T("Unavailable for this source", "此来源不支持该渠道");
                return;
            }
            if (!(cell is DataGridViewCheckBoxCell))
                row.Cells[column] = cell = new DataGridViewCheckBoxCell();
            if (!Object.Equals(cell.Value, channel.enabled)) cell.Value = channel.enabled;
            bool paused = Locked(source) || !source.enabled;
            cell.Style.BackColor = paused ? Color.FromArgb(227,231,232) :
                channel.detected ? Color.FromArgb(201,242,222) : Color.White;
            cell.Style.SelectionBackColor = paused ? Color.FromArgb(212,218,220) :
                channel.detected ? Color.FromArgb(166,228,201) : Color.FromArgb(222,235,244);
            cell.ToolTipText = source.name + " · " + Origin(origin) + " · " +
                (Locked(source) ? T("Locked", "已锁定") : paused ? T("Enable this source first", "请先开启此来源") :
                channel.detected ? T("Detected", "已检测到") : T("Not detected yet", "暂未检测到")) +
                String.Format(T(" · {0} sessions · {1} running"," · {0} 个会话 · {1} 个运行中"),channel.sessions,channel.active);
        }
        internal void Apply(Discovery report, bool hideNames = false)
        {
            if (report == null || report.sources == null || report.sources.Length == 0) return;
            onboarding = report.onboarding;
            if (confirming && !String.IsNullOrEmpty(report.error)) confirming = false;
            if (confirming && !onboarding) { Close(); return; }
            done.Enabled = !confirming;
            done.Text = onboarding ? T("Confirm selection", "确认选择") : T("Done","完成");
            CancelButton = onboarding ? null : done;
            lead.Text = (onboarding ? T("Choose what to monitor. ", "请选择要监控的来源。") : "") +
                T("Green means detected. Check the channels to monitor. Gray cells require enabling the source first.",
                "绿色表示已检测到。勾选要监控的渠道，灰色项需先开启对应来源。");
            privateMode = hideNames;
            loading = true;
            try
            {
                string previous = Selected == null ? null : Selected.key;
                if(table.Rows.Count != report.sources.Length) table.RowCount = report.sources.Length;
                int selected = 0;
                for(int i=0; i<report.sources.Length; i++)
                {
                    SourceInfo source = report.sources[i];
                    DataGridViewRow line = table.Rows[i];
                    line.Tag = source;
                    if (source.key == previous) selected = i;
                    object[] fields = {source.name,Status(source.status),source.sessions,source.active};
                    for(int j=0;j<fields.Length;j++)
                        if(!Object.Equals(fields[j],line.Cells[j].Value)) line.Cells[j].Value = fields[j];
                    for (int j = 0; j < Origins.Length; j++) ShowChannel(line, source, j);
                    line.Cells[1].Style.ForeColor = source.status == "warning" ? Amber : source.status == "ready" ? Teal : ForeColor;
                }
                if (table.CurrentRow == null || table.CurrentRow.Index != selected) table.CurrentCell = table.Rows[selected].Cells[0];
            }
            finally { loading = false; }
            Locations();
            string detected = String.Join(Environment.NewLine,(report.clients ?? new ClientInfo[0]).OrderByDescending(c => c.supported).Select(c =>
                c.name + "   ·   " + Origin(c.kind) + "   ·   " + (c.supported ? T("Supported records", "支持本地记录") : T("Detection only", "仅检测到安装，暂不支持监控"))));
            if (String.IsNullOrEmpty(detected)) detected = T("No tools detected. Enabled sources can still show readable session records.",
                "尚未检测到工具。已开启的来源仍可显示本地会话记录。");
            if (clients.Text != detected) clients.Text = detected;
            issue.Visible = !String.IsNullOrEmpty(report.error);
            if (!String.IsNullOrEmpty(report.error)) issue.Text = Failure(report.error);
        }

        // Exercise a hidden dialog without reading an installation or changing settings.
        internal static bool Check()
        {
            object command = null;
            using(var form = new Sources(delegate(object value) {command=value;return true;},false))
            {
                var auto = new SourcePath {id = "auto",label = "sessions",auto = true,exists = true};
                var manual = new SourcePath {id = "extra",label = "local",exists = true};
                var test = new Discovery {
                    sources = new[] {new SourceInfo {key = "codex",name = "Codex",enabled = true,status = "ready",
                        sessions = 3,active = 2,terminal = 1,desktop = 1,ide = 1,paths = new[] {auto,manual},
                        channels = new[] {new SourceChannel {origin = "terminal",detected = true,enabled = true,sessions = 1}}},
                        new SourceInfo {key = "antigravity",name = "Antigravity",status = "ready",enabled = true,
                            channels = new[] {new SourceChannel {origin = "desktop",detected = true,enabled = true},
                                new SourceChannel {origin = "terminal",detected = true,enabled = false}}}},
                    clients = new[] {new ClientInfo {name = "Tool",kind = "ide",supported = true}}
                };
                form.Apply(test);
                if(form.Selected == null || form.paths.Items.Count != 2 || !Object.Equals(form.table.Rows[0].Cells[4].Value,true)) return false;
                form.paths.SelectedIndex = 0;
                form.RemoveLocation();
                if(command != null) return false;
                form.paths.SelectedIndex = 1;
                form.Apply(test, true);
                if (form.paths.Items[1].ToString().Contains(manual.label)) return false;
                form.RemoveLocation();
                var serializer = new System.Web.Script.Serialization.JavaScriptSerializer();
                if(serializer.Serialize(command).IndexOf("sourceRemove",StringComparison.Ordinal) < 0) return false;
                form.ToggleSource();
                if(serializer.Serialize(command).IndexOf("sourceToggle",StringComparison.Ordinal) < 0) return false;
                test.onboarding = true;
                form.table.CurrentCell = form.table.Rows[1].Cells[4];
                form.Apply(test);
                if (form.Selected.key != "antigravity" || !Object.Equals(form.table.Rows[1].Cells[4].Value,false) ||
                    !Object.Equals(form.table.Rows[1].Cells[5].Value,true)) return false;
                form.ToggleChannel(form.Selected,"terminal");
                if (serializer.Serialize(command) != serializer.Serialize(new {
                    action = "sourceChannel",key = "antigravity",origin = "terminal",enabled = true})) return false;
                command = null;
                form.ToggleChannel(form.Selected,"ide");
                form.Selected.enabled = false;
                form.ToggleChannel(form.Selected,"desktop");
                if (command != null) return false;
                form.Finish();
                if (serializer.Serialize(command).IndexOf("sourceConfirm",StringComparison.Ordinal) < 0 || !form.confirming) return false;
                test.error = "save";
                form.Apply(test);
                if (form.confirming || !form.done.Enabled || form.IsDisposed) return false;
                test.error = "";
                form.Finish();
                test.onboarding = false;
                form.Apply(test);
                return form.IsDisposed;
            }
        }
    }
}
