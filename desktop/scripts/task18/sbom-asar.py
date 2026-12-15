"""Inspect ASAR pickle and packed bytes without running application code."""
import hashlib,json,pathlib,struct,shutil,stat,re

def require(ok,msg):
    if not ok:raise ValueError(msg)

def unique(pairs):
    out={}
    for k,v in pairs:
        require(k not in out,"duplicate ASAR JSON key")
        out[k]=v
    return out

def integrity(path,entry):
    info=entry.get("integrity")
    if info is None:
        return
    require(isinstance(info,dict) and info.get("algorithm")=="SHA256","unsupported integrity metadata")
    block=info.get("blockSize")
    require(type(block)==int and 0<block<=16*1024**2,"invalid integrity block size")
    expected=info.get("blocks")
    require(isinstance(expected,list) and all(isinstance(h,str) and re.fullmatch("[a-f0-9]{64}",h) for h in expected),"invalid block hashes")
    whole=hashlib.sha256();actual=[]
    with path.open("rb") as stream:
        while True:
            data=stream.read(block)
            if not data:break
            whole.update(data);actual.append(hashlib.sha256(data).hexdigest())
    # Electron ASAR may record one empty block for an empty member.
    if not actual and len(expected)==1:actual=[hashlib.sha256(b"").hexdigest()]
    require(whole.hexdigest()==info.get("hash") and actual==expected,"ASAR integrity mismatch")

def inspect(archive,dest,safe,max_files,max_bytes):
    archive=archive.absolute()
    require(archive.is_file() and not any(safe.linked(p) for p in (archive,*archive.parents)),"linked archive")
    dest=dest.absolute()
    require(not any(safe.linked(p) for p in dest.parents if p.exists()),"linked extraction parent")
    dest.mkdir()
    seen=set();ranges=[];count=0;total=0;unpacked=set()
    with archive.open("rb") as f:
        first=f.read(8)
        require(len(first)==8,"truncated ASAR")
        size,headsize=struct.unpack("<II",first)
        require(size==4 and 8<=headsize<=16*1024**2,"invalid ASAR header")
        header=f.read(headsize)
        require(len(header)==headsize,"truncated header")
        payload,n=struct.unpack_from("<II",header)
        require(payload==headsize-4 and 0<n<=headsize-8,"invalid pickle")
        tree=json.loads(header[8:8+n],object_pairs_hook=unique)
        base=8+headsize
        def walk(node,prefix="",depth=0):
            nonlocal count,total
            require(depth<=64 and isinstance(node.get("files"),dict),"invalid ASAR tree")
            for name,entry in node["files"].items():
                rel=prefix+name
                require("/" not in name and safe.safe_name(rel) and rel.casefold() not in seen,"unsafe ASAR path")
                seen.add(rel.casefold())
                require(len(seen)<=max_files and isinstance(entry,dict) and "link" not in entry,"ASAR link or count limit")
                if "files" in entry:
                    walk(entry,rel+"/",depth+1);continue
                length=entry.get("size")
                require(type(length)==int and length>=0,"invalid ASAR size")
                count+=1;total+=length
                require(count<=max_files and total<=max_bytes,"ASAR limit")
                if entry.get("unpacked"):
                    side=archive.with_name(archive.name+".unpacked")
                    src=side/rel
                    require(src.is_file() and not any(safe.linked(p) for p in [src,*src.parents] if p==side or side in p.parents),"missing or linked unpacked member")
                    require(src.stat().st_size==length,"unpacked size mismatch")
                    integrity(src,entry)
                    unpacked.add(rel)
                    continue
                offset=entry.get("offset")
                require(isinstance(offset,str) and offset.isdecimal(),"invalid ASAR offset")
                start=base+int(offset)
                require(start+length<=archive.stat().st_size,"ASAR bounds")
                if length:ranges.append((start,start+length))
                path=dest/rel;path.parent.mkdir(parents=True,exist_ok=True)
                f.seek(start)
                with path.open("xb") as out:
                    remaining=length
                    while remaining:
                        data=f.read(min(remaining,1024**2))
                        require(bool(data),"truncated ASAR member")
                        out.write(data);remaining-=len(data)
                integrity(path,entry)
        walk(tree)
        ranges.sort()
        require(all(a[1]<=b[0] for a,b in zip(ranges,ranges[1:])),"overlapping ASAR entries")
    side=archive.with_name(archive.name+".unpacked")
    if side.exists():
        require(side.is_dir() and not safe.linked(side),"linked unpacked root")
        actual=set()
        for p in side.rglob("*"):
            require(not safe.linked(p),"linked unpacked entry")
            if p.is_file():actual.add(p.relative_to(side).as_posix())
        require(actual==unpacked,"unpacked inventory mismatch")
    return sorted(unpacked)
