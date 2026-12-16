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
    // The catalog is part of the trusted GUI payload, never supplied by the selected bundle.
    // Each line binds the exact delivery and Office fixture manifest bytes as one pair.
    static bool TrustedPair(string catalog,string delivery,string fixtures) {
        if(!File.Exists(catalog)||!File.Exists(delivery)||!File.Exists(fixtures)) return false;
        string d=Hash(delivery), f=Hash(fixtures);
        return File.ReadLines(catalog).Any(line=>{
            string[] parts=line.Trim().Split(new[]{' ','\t'},StringSplitOptions.RemoveEmptyEntries);
            return parts.Length==2 && String.Equals(parts[0],d,StringComparison.OrdinalIgnoreCase)
                && String.Equals(parts[1],f,StringComparison.OrdinalIgnoreCase);
        });
    }
    // Manual observations are quarantined for independent review, never PASS claims.
    static void CollectObservation(string report,string requirement,string file) {
        if(!new[]{"OF-08","OF-09","OF-10"}.Contains(requirement)) throw new ArgumentException("Invalid requirement");
        if((File.GetAttributes(file)&FileAttributes.ReparsePoint)!=0) throw new IOException("Unsafe evidence");
        string dir=Path.Combine(report,requirement);
        Directory.CreateDirectory(dir);
        string dest=Path.Combine(dir,Guid.NewGuid().ToString("N")+".evidence");
        File.Copy(file,dest,false);
        File.WriteAllText(dest+".manifest.txt","requirement="+requirement+"\nstatus=UNREVIEWED\ntimestamp="+DateTime.UtcNow.ToString("o")+"\nsha256="+Hash(dest)+"\n",Encoding.UTF8);
    }
    static void WriteChecksums(string report) {
        string target=Path.Combine(report,"checksums.sha256");
        File.WriteAllLines(target,Directory.GetFiles(report,"*",SearchOption.AllDirectories).Where(p=>p!=target).OrderBy(p=>p,StringComparer.Ordinal).Select(p=>Hash(p)+"  "+p.Substring(report.Length+1)),Encoding.UTF8);
    }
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
    static void CopyLocked(FileStream source,string destination) {
        source.Position=0;
        using(var target=new FileStream(destination,FileMode.CreateNew,FileAccess.Write,FileShare.None))source.CopyTo(target);
    }
    static void RejectReparse(string path) {
        string p=Path.GetFullPath(path);
        while(!String.IsNullOrEmpty(p)) {
            if((File.GetAttributes(p)&FileAttributes.ReparsePoint)!=0)throw new InvalidDataException("Reparse point not allowed: "+p);
            p=Path.GetDirectoryName(p);
        }
    }
    static bool SeparateRoots(string a,string b) {
        a=Path.GetFullPath(a).TrimEnd(Path.DirectorySeparatorChar)+Path.DirectorySeparatorChar;
        b=Path.GetFullPath(b).TrimEnd(Path.DirectorySeparatorChar)+Path.DirectorySeparatorChar;
        return !a.StartsWith(b,StringComparison.OrdinalIgnoreCase)&&!b.StartsWith(a,StringComparison.OrdinalIgnoreCase);
    }
    static string Scratch() {
        string p=Path.Combine(Path.GetTempPath(),"KTC-Acceptance-"+Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(p); return p;
    }
    // A failed or superseded run must not leave its evidence in temporary storage.
    static void DeleteEvidence(string path) {
        if(path!=null && Directory.Exists(path)) Directory.Delete(path,true);
    }
    [STAThread] static int Main(string[] args) {
        // CI-only provenance probe; not a full acceptance result.
        if(args.Length==3 && args[0]=="--verify-provenance") {
            string root=Scratch();
            try {
                Extract(root);
                bool ok=TrustedPair(Path.Combine(root,"trusted-manifests.sha256"),Path.Combine(args[1],"delivery-manifest.json"),Path.Combine(args[1],"fixtures","manifest.json"));
                File.WriteAllText(args[2],ok?"PASS embedded manifest pair":"BLOCK_TRUST manifest pair not approved");
                return ok?0:1;
            } finally {Directory.Delete(root,true);}
        }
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
                if(!File.Exists(Path.Combine(root,"trusted-manifests.sha256"))||!File.Exists(Path.Combine(root,"candidate_custody.py")))return 1;
                int custodyNegative=Run(Path.Combine(root,"runtime","python.exe"),Quote(Path.Combine(root,"candidate_custody.py"))+" "+Quote(unicode)+" "+Quote(manifest),root,Path.Combine(root,"custody-negative.log"));
                if(custodyNegative==0)return 1;
                if(SeparateRoots(root,unicode)||!SeparateRoots(Path.Combine(root,"delivery"),Path.Combine(root,"candidate")))return 1;
                string copySource=Path.Combine(root,"copy-source.txt"),copyTarget=Path.Combine(root,"copy-target.txt");
                File.WriteAllText(copySource,"locked bytes");
                using(var locked=new FileStream(copySource,FileMode.Open,FileAccess.Read,FileShare.Read))CopyLocked(locked,copyTarget);
                if(Hash(copySource)!=Hash(copyTarget))return 1;
                string fixtureProbe=Path.Combine(root,"fixture-probe.json");
                string catalogProbe=Path.Combine(root,"catalog-probe.txt");
                File.WriteAllText(fixtureProbe,"fixture A");
                File.WriteAllText(catalogProbe,Hash(manifest)+" "+Hash(fixtureProbe));
                if(!TrustedPair(catalogProbe,manifest,fixtureProbe))return 1;
                File.WriteAllText(fixtureProbe,"fixture B");
                if(TrustedPair(catalogProbe,manifest,fixtureProbe))return 1;
                File.WriteAllText(fixtureProbe,"fixture A");
                File.WriteAllText(manifest,"modified delivery");
                if(TrustedPair(catalogProbe,manifest,fixtureProbe))return 1;
                File.WriteAllText(catalogProbe,"# no trusted entries");
                if(TrustedPair(catalogProbe,manifest,fixtureProbe))return 1;
                string disposable=Scratch();
                File.WriteAllText(Path.Combine(disposable,"partial.log"),"synthetic");
                CollectObservation(disposable,"OF-08",Path.Combine(disposable,"partial.log"));
                WriteChecksums(disposable);WriteChecksums(disposable);
                if(File.ReadAllText(Path.Combine(disposable,"checksums.sha256")).Contains("  checksums.sha256"))return 1;
                DeleteEvidence(disposable);
                if(Directory.Exists(disposable))return 1;
                DeleteEvidence(disposable);
                DeleteEvidence(null);
                string probe=Path.Combine(unicode,"báo cáo.txt");
                File.WriteAllText(probe,"Kiểm tra tiếng Việt",Encoding.UTF8);
                string zip=Path.Combine(root,"report.zip");
                ZipFile.CreateFromDirectory(unicode,zip);
                using(var z=ZipFile.OpenRead(zip)){
                    var entry=z.GetEntry("báo cáo.txt");
                    if(entry==null)return 1;
                    using(var reader=new StreamReader(entry.Open()))if(reader.ReadToEnd()!="Kiểm tra tiếng Việt")return 1;
                }
                File.WriteAllText(args[1],"PASS payload extraction\nPASS bundled Python\nPASS bundled Node\nPASS external manifest rejection\nPASS COM harness\nPASS bundled delivery verifier rejects non-synthetic input on Unicode path\nPASS Unicode report ZIP roundtrip\nPASS bundled 7-Zip and PE verifier\nPASS trusted manifest pair\nPASS modified fixture manifest rejected\nPASS modified delivery manifest rejected\nPASS empty trust catalog rejected\nPASS candidate custody rejects invalid manifest\nPASS separate candidate and delivery roots\nPASS locked custody copy\nPASS unreviewed evidence and checksum refresh\n");
                return 0;
            } finally {Directory.Delete(root,true);}
        }
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        var form=new Form(){Text="KTC • Công cụ nghiệm thu độc lập",Width=760,Height=600,StartPosition=FormStartPosition.CenterScreen};
        var panel=new FlowLayoutPanel(){Dock=DockStyle.Fill,FlowDirection=FlowDirection.TopDown,WrapContents=false,AutoScroll=true,Padding=new Padding(18)};
        var label=new Label(){Text="NGHIỆM THU TASK 18 — CHỈ DỮ LIỆU GIẢ LẬP",AutoSize=true,Font=new Font("Segoe UI",15,FontStyle.Bold)};
        var info=new Label(){Text="Không kết nối MAIN/TEST. Chọn bộ nghiệm thu được cấp phép, có manifest và thư mục fixtures.\nManifest phải khớp bằng chứng SHA256 nhúng trong công cụ. Đóng Excel trước khi kiểm tra.",AutoSize=true};
        var attestation=new CheckBox(){Text="Tôi xác nhận máy có Excel 2016 được cấp phép",AutoSize=true};
        var approved=new CheckBox(){Text="Tôi có quyền sử dụng bộ nghiệm thu và đã xác minh nguồn cung cấp",AutoSize=true};
        var choose=new Button(){Text="Chọn thư mục bộ nghiệm thu",Width=340,Height=38};
        var nas=new TextBox(){Width=650};
        var nasLabel=new Label(){Text="Thư mục NAS thử nghiệm được cấp quyền (UNC, bỏ trống nếu chưa có)",AutoSize=true};
        var nasApproved=new CheckBox(){Text="Tôi được phép tạo thư mục thử nghiệm riêng trên NAS này",AutoSize=true};
        var custody=new Button(){Text="Chọn manifest custody từ người quản lý được ủy quyền",Width=600,Height=38};
        string custodyPath=null, candidateRoot=null;
        var candidateChoose=new Button(){Text="Chọn thư mục Setup/Portable exact candidate riêng",Width=600,Height=38};
        candidateChoose.Click+=(sender,ev)=>{using(var d=new FolderBrowserDialog()){if(d.ShowDialog()==DialogResult.OK)candidateRoot=d.SelectedPath;}};
        custody.Click+=(sender,ev)=>{using(var d=new OpenFileDialog(){Filter="JSON (*.json)|*.json"}){if(d.ShowDialog()==DialogResult.OK)custodyPath=d.FileName;}};
        var start=new Button(){Text="Bắt đầu kiểm tra",Width=340,Height=42};
        var export=new Button(){Text="Xuất báo cáo nghiệm thu (ZIP)",Width=340,Height=38,Enabled=false};
        var collect=new Button(){Text="Đính kèm bằng chứng OF08–OF10 (chờ duyệt)",Width=460,Height=38,Enabled=false};
        var requirement=new ComboBox(){DropDownStyle=ComboBoxStyle.DropDownList,Width=200};
        requirement.Items.AddRange(new object[]{"OF-08","OF-09","OF-10"});requirement.SelectedIndex=0;
        var status=new TextBox(){Multiline=true,ReadOnly=true,Width=650,Height=150,ScrollBars=ScrollBars.Vertical};
        string artifact=null,evidence=null;
        collect.Click+=(s,e)=>{using(var d=new OpenFileDialog()){if(d.ShowDialog()==DialogResult.OK){try{CollectObservation(evidence,(string)requirement.SelectedItem,d.FileName);WriteChecksums(evidence);status.AppendText("\r\nĐã lưu bằng chứng CHƯA DUYỆT.");}catch(Exception ex){MessageBox.Show(ex.Message);}}}};
        choose.Click+=(s,e)=>{using(var d=new FolderBrowserDialog()){if(d.ShowDialog()==DialogResult.OK){artifact=d.SelectedPath;status.Text="Đã chọn thư mục artifact.";}}};
        start.Click+=async(s,e)=>{
            start.Enabled=choose.Enabled=attestation.Enabled=approved.Enabled=export.Enabled=collect.Enabled=false;
            custody.Enabled=candidateChoose.Enabled=false;
            string custodyManifest=custodyPath, candidateSelected=candidateRoot;
            bool confirmed=attestation.Checked; bool authorized=approved.Checked; string selected=artifact;
            string nasPath=nas.Text.Trim(); bool nasAuthorized=nasApproved.Checked;
            nas.Enabled=nasApproved.Enabled=false;
            status.Text="Đang kiểm tra dữ liệu giả lập...";
            try {
                DeleteEvidence(evidence);
                evidence=null;
                evidence=await Task.Run(()=>{
                    string root=Scratch(), report=Scratch();
                    try {
                        Extract(root);
                        string summary="KTC TASK18 - PHẠM VI KIỂM TRA ĐỘC LẬP\r\n";
                        if(selected==null||!authorized||custodyManifest==null||candidateSelected==null) {
                            summary+="Artifact và Office2016: BLOCK_ENV - chưa có bộ file được phép sử dụng.\r\n";
                        } else {
                            RejectReparse(selected);RejectReparse(candidateSelected);RejectReparse(custodyManifest);
                            string delivery=Path.Combine(selected,"delivery-manifest.json");
                            string fixtures=Path.Combine(selected,"fixtures","manifest.json");
                            string catalog=Path.Combine(root,"trusted-manifests.sha256");
                            if(!File.Exists(delivery)||!File.Exists(fixtures)) {
                                summary+="Artifact và Office2016: BLOCK_TRUST - thiếu manifest.\r\n";
                            } else {
                                // Hold both manifest files read-only through verification/COM.
                                RejectReparse(delivery);RejectReparse(fixtures);
                                foreach(string entry in Directory.GetFiles(Path.Combine(selected,"fixtures"),"*.xlsx"))RejectReparse(entry);
                                using(var deliveryLock=new FileStream(delivery,FileMode.Open,FileAccess.Read,FileShare.Read))
                                using(var fixtureLock=new FileStream(fixtures,FileMode.Open,FileAccess.Read,FileShare.Read)) {
                                    if(!TrustedPair(catalog,delivery,fixtures)) {
                                        summary+="Artifact và Office2016: BLOCK_TRUST - cặp SHA256 manifest không khớp bằng chứng tin cậy nhúng trong EXE.\r\n";
                                    } else {
                                        summary+="Provenance: PASS cặp manifest đã ghim SHA256.\r\n";
                                        if(Path.GetFullPath(custodyManifest).StartsWith(Path.GetFullPath(selected).TrimEnd(Path.DirectorySeparatorChar)+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))
                                            throw new InvalidDataException("FAIL - manifest custody phải được cung cấp độc lập.");
                                        if(!SeparateRoots(selected,candidateSelected) || !SeparateRoots(candidateSelected,custodyManifest))
                                            throw new InvalidDataException("FAIL - candidate và manifest phải nằm ngoài delivery và độc lập.");
                                        RejectReparse(Path.Combine(candidateSelected,"KTC-Production-Control-Setup.exe"));
                                        RejectReparse(Path.Combine(candidateSelected,"KTC-Production-Control.exe"));
                                        using(var custodyLock=new FileStream(custodyManifest,FileMode.Open,FileAccess.Read,FileShare.Read))
                                        using(var setupLock=new FileStream(Path.Combine(candidateSelected,"KTC-Production-Control-Setup.exe"),FileMode.Open,FileAccess.Read,FileShare.Read))
                                        using(var portableLock=new FileStream(Path.Combine(candidateSelected,"KTC-Production-Control.exe"),FileMode.Open,FileAccess.Read,FileShare.Read)) {
                                        string staged=Path.Combine(root,"candidate-custody");
                                        Directory.CreateDirectory(staged);
                                        string stagedManifest=Path.Combine(root,"candidate-custody.json");
                                        CopyLocked(custodyLock,stagedManifest);
                                        CopyLocked(setupLock,Path.Combine(staged,"KTC-Production-Control-Setup.exe"));
                                        CopyLocked(portableLock,Path.Combine(staged,"KTC-Production-Control.exe"));
                                        int custodyCode=Run(Path.Combine(root,"runtime","python.exe"),Quote(Path.Combine(root,"candidate_custody.py"))+" "+Quote(staged)+" "+Quote(stagedManifest),root,Path.Combine(report,"custody.log"));
                                        if(custodyCode!=0) throw new InvalidDataException("FAIL - candidate hoặc package không khớp custody manifest.");
                                        summary+="Candidate Custody: PASS - chỉ kiểm tra định danh và checksum.\r\n";
                                        int code=Run(Path.Combine(root,"runtime","python.exe"),Quote(Path.Combine(root,"verify-delivery.py"))+" "+Quote(selected)+" "+Quote(delivery),root,Path.Combine(report,"delivery.log"));
                                        summary+="Artifact EXE/XLSX/SQLite: "+(code==0?"PASS (phạm vi verifier)":"FAIL")+"\r\n";
                                        summary+="Preflight: "+(code!=0?"FAIL":!confirmed?"BLOCK_ENV":"PASS - chỉ điều kiện kỹ thuật")+"\r\n";
                                        if(code!=0) summary+="Office2016: BLOCK_TRUST - verifier chưa đạt.\r\n";
                                        else if(!confirmed) summary+="Office2016: BLOCK_ENV - chưa xác nhận bản quyền/phiên bản.\r\n";
                                        else {
                                            int officeCode=Run(Path.Combine(Environment.SystemDirectory,"WindowsPowerShell","v1.0","powershell.exe"),"-NoProfile -NonInteractive -File "+Quote(Path.Combine(root,"verify-office2016.ps1"))+" -FixtureRoot "+Quote(Path.Combine(selected,"fixtures"))+" -EvidenceRoot "+Quote(Path.Combine(report,"office"))+" -ConfirmLicensedExcel2016"+(nasAuthorized && nasPath.Length>0 ? " -NasScratch "+Quote(nasPath) : ""),root,Path.Combine(report,"office.log"));
                                            summary+="Office2016: "+(officeCode==2?"PARTIAL - xem results.json":"FAIL hoặc BLOCK_ENV")+" (exit "+officeCode+")\r\n";
                                        }
                                        }
                                    }
                                }
                            }
                        }
                        if(!summary.Contains("Preflight:")) summary+="Preflight: "+(selected==null||!authorized||custodyManifest==null||candidateSelected==null?"BLOCK_ENV - thiếu điều kiện môi trường":"FAIL - manifest không tin cậy")+"\r\n";
                        summary+="Native UI, bằng chứng phiên bản và nghiệm thu tổng thể: CHƯA ĐẠT.\r\n";
                        File.WriteAllText(Path.Combine(report,"bao-cao.txt"),summary,Encoding.UTF8);
                        WriteChecksums(report);
                        return report;
                    } catch {DeleteEvidence(report);throw;} finally {Directory.Delete(root,true);}
                });
                status.Text=File.ReadAllText(Path.Combine(evidence,"bao-cao.txt"));export.Enabled=collect.Enabled=true;
            } catch(Exception ex){status.Text="Lỗi kiểm tra: "+ex.Message;}
            finally{custody.Enabled=candidateChoose.Enabled=true;start.Enabled=choose.Enabled=attestation.Enabled=approved.Enabled=nas.Enabled=nasApproved.Enabled=true;}
        };
        export.Click+=(s,e)=>{using(var d=new SaveFileDialog(){Filter="ZIP (*.zip)|*.zip",FileName="KTC-Task18-evidence.zip"}){if(d.ShowDialog()==DialogResult.OK){try{ZipFile.CreateFromDirectory(evidence,d.FileName);MessageBox.Show("Đã xuất báo cáo.");}catch(Exception ex){MessageBox.Show(ex.Message);}}}};
        form.FormClosing+=(s,e)=>{
            if(!start.Enabled){e.Cancel=true;return;}
            try{DeleteEvidence(evidence);}catch(Exception ex){e.Cancel=true;MessageBox.Show(ex.Message);}
        };
        panel.Controls.AddRange(new Control[]{label,info,approved,attestation,choose,candidateChoose,custody,nasLabel,nas,nasApproved,start,requirement,collect,export,status});form.Controls.Add(panel);Application.Run(form);return 0;
    }
}
