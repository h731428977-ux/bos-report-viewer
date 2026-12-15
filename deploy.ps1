#requires -Version 4.0
param(
 [string]$Root,
 [ValidateSet('Check','Install','Rollback')][string]$Mode='Check',
 [ValidateSet('Fast','Common')][string]$Entry='Fast'
)
$ErrorActionPreference='Stop'
if(!$Root){$Root=(Read-Host '请输入包含 portal422 的项目根目录').Trim('"')}
if(!$Root -or ![IO.Path]::IsPathRooted($Root)){throw '请使用绝对路径'}
$rootPath=(Resolve-Path -LiteralPath $Root).ProviderPath
$n=Join-Path $rootPath 'portal422/server/default/deploy/nds.war/html/nds'
$backup=Join-Path $rootPath 'bos-viewer-backup-111'
$viewer=Join-Path $n 'cxtab/webviewer'
if(!(Test-Path -LiteralPath "$n/cxtab" -PathType Container)){throw '未找到报表目录'}
function Get-Digest([byte[]]$data){
 $sha=[Security.Cryptography.SHA256]::Create()
 try {return [BitConverter]::ToString($sha.ComputeHash($data)).Replace('-','')}
 finally {$sha.Dispose()}
}
function Get-FileDigest($path){Get-Digest ([IO.File]::ReadAllBytes($path))}
function Confirm-Assets($base,$list){
 foreach($line in (Get-Content -LiteralPath $list)){
  $pair=$line -split ' ',2
  if($pair[1] -notmatch '^webviewer/(vendor/)?[a-zA-Z0-9_][a-zA-Z0-9_.-]+$'){throw '资源清单无效'}
  if((Get-FileDigest (Join-Path $base $pair[1])) -ne $pair[0]){throw "资源不一致 $($pair[1])"}
 }
}
if($Mode -eq 'Rollback'){
 $Entry=(Get-Content -LiteralPath "$backup/entry.txt" -Raw).Trim()
}
# Fingerprints only. Never replace a customized portal bundle with a stock copy.
if($Entry -eq 'Fast'){
 $js=Join-Path $n 'js/portal_aio_zh_CN_min.js'
 $known=@('6D6DCE47413EB3CD3AF5E0486CB9726712C35F0F358EBDEA929CBF850A109A40',
          '9D3B12A1DD4EFEA42E2A76E4AC64B3D7AB7E17C3632F1A823D918E44ED5C5E26')
}else{
 $js=Join-Path $n 'js/common.js'
 $known=@('299C7B79F151B24EA61FE066A7ED67F3393E628594D9F1C57D5AE362E1670B54')
}
$bak=Join-Path $backup 'original.js.bak'
if($Mode -eq 'Rollback'){
 $old=Get-FileDigest $bak
 if($old -notin $known -or (Get-FileDigest $js) -ne (Get-Content "$backup/installed.sha256" -Raw).Trim()){throw '入口已变化，停止回退'}
 Confirm-Assets "$n/cxtab" "$backup/assets.txt"
 if(Test-Path "$backup/disabled"){throw '回退目录已存在'}
 [IO.File]::Copy($bak,"$backup/restore.tmp")
 [IO.File]::Replace("$backup/restore.tmp",$js,"$backup/installed.js")
 if((Get-FileDigest $js) -ne $old){throw '请核对入口恢复情况'}
 Move-Item -LiteralPath $viewer -Destination "$backup/disabled"
 Write-Output '已回退，请强制刷新。'
 return
}
$old=Get-FileDigest $js
if($old -notin $known){throw '入口版本未验证或已安装，请勿覆盖。'}
if((Test-Path $backup) -or (Test-Path $viewer)){throw '已有备份或查看器，停止覆盖。'}
Confirm-Assets $PSScriptRoot "$PSScriptRoot/assets.txt"
[byte[]]$data=[IO.File]::ReadAllBytes($js)+[IO.File]::ReadAllBytes("$PSScriptRoot/entry.js")
$updated=Get-Digest $data
Write-Output "检查通过 $js"
if($Mode -eq 'Check'){return}
New-Item -ItemType Directory -Path $backup | Out-Null
[IO.File]::Copy($js,$bak)
if((Get-FileDigest $bak) -ne $old){throw '原文件已变化'}
$Entry | Set-Content "$backup/entry.txt" -Encoding ASCII
$updated | Set-Content "$backup/installed.sha256" -Encoding ASCII
Copy-Item "$PSScriptRoot/assets.txt" $backup
[IO.File]::WriteAllBytes("$backup/entry.tmp",$data)
Copy-Item -LiteralPath "$PSScriptRoot/webviewer" $backup -Recurse
Confirm-Assets $backup "$backup/assets.txt"
if((Get-FileDigest $js) -ne $old){throw '入口已变化'}
[IO.Directory]::Move("$backup/webviewer",$viewer)
try {
 [IO.File]::Replace("$backup/entry.tmp",$js,"$backup/before.js")
 if((Get-FileDigest $js) -ne $updated){throw '入口写入校验失败'}
} catch {
 if((Get-FileDigest $js) -eq $old){[IO.Directory]::Move($viewer,"$backup/disabled")}
 throw
}
Write-Output "安装完成。备份保存在 $backup 。停用旧插件并按 Ctrl+F5。"
