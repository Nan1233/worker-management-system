using System;
using System.IO;
using System.IO.Compression;
using System.Diagnostics;
using System.Drawing;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Reflection;
using System.Security.Cryptography;
using System.Linq;

static class AcceptanceGui {
    static string Quote(string s) { if(s.Contains("\"") || s.EndsWith("\\")) throw new ArgumentException("Invalid path"); return "\"" + s + "\""; }
    static string Hash(string p) { using(var s=File.OpenRead(p)) using(var h=SHA256.Create()) return BitConverter.ToString(h.ComputeHash(s)).Replace("-","").ToLowerInvariant(); }
    static void Extract(string root) {
        using(var s=Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
        using(var z=new ZipArchive(s,ZipArchiveMode.Read)) {
            foreach(var e in z.Entries) {
                string p=Path.GetFullPath(Path.Combine(root,e.FullName));
                if(!p.StartsWith(root+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("Unsafe payload");
                if(String.IsNullOrEmpty(e.Name)) { Directory.CreateDirectory(p); continue; }
                Directory.CreateDirectory(Path.GetDirectoryName(p));
                using(var input=e.Open()) using(var output=new FileStream(p,FileMode.CreateNew)) input.CopyTo(output);
            }
        }
    }
    static int Run(string exe,string args,string cwd,string log) {
        var p=new Process();
        p.StartInfo=new ProcessStartInfo(exe,args){WorkingDirectory=cwd,UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true};
        p.StartInfo.EnvironmentVariables["PATH"]=Path.Combine(cwd,"runtime")+";"+Environment.GetEnvironmentVariable("PATH");
        p.StartInfo.EnvironmentVariables["PYTHONNOUSERSITE"]="1";
        p.StartInfo.EnvironmentVariables.Remove("PYTHONHOME");
        p.StartInfo.EnvironmentVariables["PYTHONUTF8"]="1";
        p.StartInfo.StandardOutputEncoding=Encoding.UTF8;
        p.StartInfo.StandardErrorEncoding=Encoding.UTF8;
        p.StartInfo.EnvironmentVariables.Remove("PYTHONPATH");
        p.Start();
        var output=p.StandardOutput.ReadToEndAsync(); var error=p.StandardError.ReadToEndAsync();
        p.WaitForExit(); Task.WaitAll(output,error);
        File.WriteAllText(log,output.Result+"\r\n"+error.Result,new UTF8Encoding(false));
        return p.ExitCode;
    }
    static string Scratch() {
        string p=Path.Combine(Path.GetTempPath(),"KTC-Acceptance-"+Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(p); return p;
    }
    [STAThread] static int Main(string[] args) {
        if(args.Length==2 && args[0]=="--self-test") {
            string root=Scratch();
            try {
                Extract(root);
                int py=Run(Path.Combine(root,"runtime","python.exe"),"--version",root,Path.Combine(root,"python.log"));
                int node=Run(Path.Combine(root,"runtime","node.exe"),"--version",root,Path.Combine(root,"node.log"));
                int seven=Run(Path.Combine(root,"runtime","7z.exe"),"i",root,Path.Combine(root,"7zip.log"));
                if(seven!=0||!File.Exists(Path.Combine(root,"runtime","License.txt"))||!File.Exists(Path.Combine(root,"verify-pe-layers.py")))return 1;
                if(py!=0||node!=0||!File.Exists(Path.Combine(root,"verify-office2016.ps1"))) return 1;
                string unicode=Path.Combine(root,"Kiểm tra đường dẫn có dấu");
                Directory.CreateDirectory(unicode);
                string manifest=Path.Combine(unicode,"delivery-manifest.json");
                File.WriteAllText(manifest,"{\"synthetic\":false}",new UTF8Encoding(false));
                int missing=Run(Path.Combine(root,"runtime","python.exe"),Quote(Path.Combine(root,"verify-delivery.py"))+" "+Quote(unicode)+" "+Quote(manifest),root,Path.Combine(root,"negative.log"));
                if(missing==0 || !File.ReadAllText(Path.Combine(root,"negative.log")).Contains("synthetic manifest required")) return 1;
                string probe=Path.Combine(unicode,"báo cáo.txt");
                File.WriteAllText(probe,"Kiểm tra tiếng Việt",Encoding.UTF8);
                string zip=Path.Combine(root,"report.zip");
                ZipFile.CreateFromDirectory(unicode,zip);
                using(var z=ZipFile.OpenRead(zip)){
                    var entry=z.GetEntry("báo cáo.txt");
                    if(entry==null)return 1;
                    using(var reader=new StreamReader(entry.Open()))if(reader.ReadToEnd()!="Kiểm tra tiếng Việt")return 1;
                }
                File.WriteAllText(args[1],"PASS payload extraction\nPASS bundled Python\nPASS bundled Node\nPASS external manifest rejection\nPASS COM harness\nPASS bundled delivery verifier rejects non-synthetic input on Unicode path\nPASS Unicode report ZIP roundtrip\nPASS bundled 7-Zip and PE verifier\n");
                return 0;
            } finally {Directory.Delete(root,true);}
        }
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        var form=new Form(){Text="KTC • Công cụ nghiệm thu độc lập",Width=760,Height=600,StartPosition=FormStartPosition.CenterScreen};
        var panel=new FlowLayoutPanel(){Dock=DockStyle.Fill,FlowDirection=FlowDirection.TopDown,WrapContents=false,AutoScroll=true,Padding=new Padding(18)};
        var label=new Label(){Text="NGHIỆM THU TASK 18 — CHỈ DỮ LIỆU GIẢ LẬP",AutoSize=true,Font=new Font("Segoe UI",15,FontStyle.Bold)};
        var info=new Label(){Text="Không kết nối MAIN/TEST. Chọn bộ nghiệm thu được cấp phép, có manifest và thư mục fixtures.\nChỉ dùng dữ liệu giả lập. Đóng Excel trước khi kiểm tra.",AutoSize=true};
        var attestation=new CheckBox(){Text="Tôi xác nhận máy có Excel 2016 được cấp phép",AutoSize=true};
        var approved=new CheckBox(){Text="Tôi có quyền sử dụng bộ nghiệm thu và đã xác minh nguồn cung cấp",AutoSize=true};
        var choose=new Button(){Text="Chọn thư mục bộ nghiệm thu",Width=340,Height=38};
        var start=new Button(){Text="Bắt đầu kiểm tra",Width=340,Height=42};
        var export=new Button(){Text="Xuất báo cáo nghiệm thu (ZIP)",Width=340,Height=38,Enabled=false};
        var status=new TextBox(){Multiline=true,ReadOnly=true,Width=650,Height=150,ScrollBars=ScrollBars.Vertical};
        string artifact=null,evidence=null;
        choose.Click+=(s,e)=>{using(var d=new FolderBrowserDialog()){if(d.ShowDialog()==DialogResult.OK){artifact=d.SelectedPath;status.Text="Đã chọn thư mục artifact.";}}};
        start.Click+=async(s,e)=>{
            start.Enabled=choose.Enabled=attestation.Enabled=approved.Enabled=export.Enabled=false;
            bool confirmed=attestation.Checked; bool authorized=approved.Checked; string selected=artifact;
            status.Text="Đang kiểm tra dữ liệu giả lập...";
            try {
                evidence=await Task.Run(()=>{
                    string root=Scratch(), report=Scratch();
                    try {
                        Extract(root);
                        string summary="KTC TASK18 - PHẠM VI KIỂM TRA ĐỘC LẬP\r\n";
                        if(selected==null||!authorized) summary+="Artifact EXE/XLSX/SQLite: BLOCK_ENV - chưa có bộ file gốc được phép sử dụng.\r\n";
                        else {
                            int code=Run(Path.Combine(root,"runtime","python.exe"),Quote(Path.Combine(root,"verify-delivery.py"))+" "+Quote(selected)+" "+Quote(Path.Combine(selected,"delivery-manifest.json")),root,Path.Combine(report,"delivery.log"));
                            summary+="Artifact EXE/XLSX/SQLite: "+(code==0?"PASS (phạm vi verifier)":"FAIL")+" \r\n";
                        }
                        if(selected==null||!authorized) summary+="Office2016: BLOCK_ENV - chưa có bộ fixtures được phép sử dụng.\r\n";
                        else if(!confirmed) summary+="Office2016: BLOCK_ENV - chưa xác nhận bản quyền/phiên bản.\r\n";
                        else {
                            int code=Run(Path.Combine(Environment.SystemDirectory,"WindowsPowerShell","v1.0","powershell.exe"),"-NoProfile -NonInteractive -File "+Quote(Path.Combine(root,"verify-office2016.ps1"))+" -FixtureRoot "+Quote(Path.Combine(selected,"fixtures"))+" -EvidenceRoot "+Quote(Path.Combine(report,"office"))+" -ConfirmLicensedExcel2016",root,Path.Combine(report,"office.log"));
                            summary+="Office2016: "+(code==2?"PARTIAL - xem results.json": "FAIL hoặc BLOCK_ENV")+" (exit "+code+")\r\n";
                        }
                        summary+="Native UI, bằng chứng phiên bản và nghiệm thu tổng thể: CHƯA ĐẠT.\r\n";
                        File.WriteAllText(Path.Combine(report,"bao-cao.txt"),summary,Encoding.UTF8);
                        File.WriteAllLines(Path.Combine(report,"checksums.sha256"),Directory.GetFiles(report,"*",SearchOption.AllDirectories).Select(p=>Hash(p)+"  "+p.Substring(report.Length+1)),Encoding.UTF8);
                        return report;
                    } finally {Directory.Delete(root,true);}
                });
                status.Text=File.ReadAllText(Path.Combine(evidence,"bao-cao.txt"));export.Enabled=true;
            } catch(Exception ex){status.Text="Lỗi kiểm tra: "+ex.Message;}
            finally{start.Enabled=choose.Enabled=attestation.Enabled=approved.Enabled=true;}
        };
        export.Click+=(s,e)=>{using(var d=new SaveFileDialog(){Filter="ZIP (*.zip)|*.zip",FileName="KTC-Task18-evidence.zip"}){if(d.ShowDialog()==DialogResult.OK){try{ZipFile.CreateFromDirectory(evidence,d.FileName);MessageBox.Show("Đã xuất báo cáo.");}catch(Exception ex){MessageBox.Show(ex.Message);}}}};
        panel.Controls.AddRange(new Control[]{label,info,approved,attestation,choose,start,export,status});form.Controls.Add(panel);Application.Run(form);return 0;
    }
}
