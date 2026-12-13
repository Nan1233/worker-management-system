using System;
using System.IO;
using System.Diagnostics;
using System.Drawing;
using System.Windows.Forms;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Collections;
using System.Collections.Generic;
class App:Form {
 string root=AppDomain.CurrentDomain.BaseDirectory;
 Button run=new Button(),open=new Button(); Label status=new Label(); ProgressBar progress=new ProgressBar(); TextBox details=new TextBox();
 [STAThread] static void Main(){Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);Application.Run(new App());}
 App(){Text="Kiểm tra tương thích Excel 2016 — KTC WMS";ClientSize=new Size(660,420);Font=new Font("Segoe UI",10);StartPosition=FormStartPosition.CenterScreen;
 run.Text="Kiểm tra tự động";run.SetBounds(20,20,200,40);open.Text="Mở thư mục kết quả";open.SetBounds(235,20,220,40);status.SetBounds(20,75,620,55);status.Text="Chỉ kiểm tra workbook mẫu. Không sửa dữ liệu thật.";progress.SetBounds(20,135,620,22);details.SetBounds(20,170,620,225);details.Multiline=true;details.ReadOnly=true;details.ScrollBars=ScrollBars.Vertical;
 Controls.AddRange(new Control[]{run,open,status,progress,details});run.Click+=async(s,e)=>await Check();open.Click+=(s,e)=>{Directory.CreateDirectory(Path.Combine(root,"results"));Process.Start("explorer.exe",Path.Combine(root,"results"));};FormClosing+=(s,e)=>{if(!run.Enabled){e.Cancel=true;MessageBox.Show("Đang kiểm tra. Hãy chờ kết quả hoặc timeout.");}};}
 async Task Check(){run.Enabled=false;progress.Style=ProgressBarStyle.Marquee;status.Text="Đang kiểm tra Excel và tính lại công thức...";details.Clear();string folder=Path.Combine(root,"results"),result=Path.Combine(folder,"excel2016-results.json");Directory.CreateDirectory(folder);if(File.Exists(result))File.Delete(result);
 try{await Task.Run(()=>{var psi=new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System),"WindowsPowerShell","v1.0","powershell.exe"),"-NoProfile -NonInteractive -File \""+Path.Combine(root,"task09-excel2016.ps1")+"\"");psi.WorkingDirectory=root;psi.UseShellExecute=false;psi.CreateNoWindow=true;using(var p=Process.Start(psi)){if(!p.WaitForExit(300000)){p.Kill();p.WaitForExit();throw new Exception("Quá 5 phút. Có thể Excel đang hiển thị hộp thoại. Không tự đóng phiên Excel của bạn.");}if(!File.Exists(result))throw new Exception("Không có báo cáo. Kiểm tra chính sách chạy script hoặc cài đặt Excel.");}});
 var d=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(File.ReadAllText(result));var checks=d.ContainsKey("checks")?d["checks"] as ArrayList:null;int pass=0,fail=0;if(checks!=null)foreach(var x in checks){var q=x as Dictionary<string,object>;if(q!=null&&Convert.ToString(q["status"])=="PASS")pass++;else fail++;}bool ok=Convert.ToString(d["status"])=="PASS";status.Text="Excel "+Convert.ToString(d["version"])+" / build "+Convert.ToString(d["build"])+" — "+(ok?"PASS":"FAIL")+" | "+pass+" PASS / "+(fail+(ok?0:1))+" FAIL";details.Text=File.ReadAllText(result);}
 catch(Exception e){status.Text="FAIL — không hoàn tất kiểm tra";details.Text=e.Message;if(!File.Exists(result))File.WriteAllText(result,new JavaScriptSerializer().Serialize(new {candidate="0c7bcacd3a843c19a88be606b53f485069fcafb5",status="FAIL",error=e.Message,testCount=0}));}
 finally{progress.Style=ProgressBarStyle.Blocks;progress.Value=100;run.Enabled=true;}}
}
