use base64::{engine::general_purpose::STANDARD, Engine};
use chrono::{DateTime, Local, NaiveDateTime, TimeZone, Utc};
use percent_encoding::{percent_decode_str, utf8_percent_encode, NON_ALPHANUMERIC};
use serde_json::Value;
use sha2::Digest;
use std::path::Path;

pub const TOOLS: [&str; 9] = [
    "Base64",
    "时间戳",
    "UUID",
    "哈希",
    "URL",
    "进制",
    "Unicode",
    "JSON",
    "二维码",
];
pub const MODES: [&[&str]; 9] = [
    &["编码", "解码"],
    &["本地", "UTC"],
    &["小写", "大写"],
    &["小写", "大写"],
    &["编码", "解码"],
    &["10", "2", "8", "16", "36"],
    &["转义", "还原", "U+", "HTML"],
    &[
        "格式化",
        "压缩",
        "转义",
        "还原",
        "树形",
        "CSV",
        "XML",
        "Schema",
        "TypeScript",
        "Python",
    ],
    &["图片解码"],
];
const URL_SAFE: &percent_encoding::AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'_')
    .remove(b'.')
    .remove(b'~');
type ResultText = Result<String, String>;
pub fn detect(s: &str) -> usize {
    let s = s.trim();
    if uuid::Uuid::parse_str(s).is_ok() {
        2
    } else if s.starts_with(['{', '[']) {
        7
    } else if matches!(s.len(), 10 | 13) && s.parse::<i64>().is_ok() {
        1
    } else if s.starts_with("0x") || s.starts_with("0b") {
        5
    } else if s.contains("\\u") || s.contains("U+") || s.contains("&#") {
        6
    } else if s.contains('%') || s.contains("://") {
        4
    } else if s.starts_with("data:image/") {
        8
    } else {
        0
    }
}
fn date(s: &str, utc: bool) -> ResultText {
    let d = if s.is_empty() {
        Utc::now()
    } else if let Ok(n) = s.parse::<i64>() {
        let ms = if s.trim_start_matches('-').len() <= 10 {
            n.checked_mul(1000)
        } else {
            Some(n)
        };
        ms.and_then(DateTime::<Utc>::from_timestamp_millis)
            .ok_or("时间戳越界")?
    } else if let Ok(d) = DateTime::parse_from_rfc3339(s) {
        d.to_utc()
    } else {
        let mut text = s.replace('/', "-").replace('T', " ");
        if text.len() == 10 {
            text.push_str(" 00:00:00")
        }
        let n = NaiveDateTime::parse_from_str(&text, "%Y-%m-%d %H:%M:%S%.f")
            .map_err(|_| "请使用 YYYY-MM-DD HH:mm:ss")?;
        if utc {
            n.and_utc()
        } else {
            Local
                .from_local_datetime(&n)
                .single()
                .ok_or("本地时间不明确")?
                .to_utc()
        }
    };
    Ok(format!(
        "秒  {}\n毫秒  {}\n本地  {}\nUTC  {}",
        d.timestamp(),
        d.timestamp_millis(),
        d.with_timezone(&Local).to_rfc3339(),
        d.to_rfc3339()
    ))
}
fn unescape(s: &str) -> ResultText {
    let mut rest = s;
    let mut units = vec![];
    while !rest.is_empty() {
        let spec = [
            ("\\u{", "}", 16),
            ("\\u", "", 16),
            ("\\x", "", 16),
            ("U+", "", 16),
            ("&#x", ";", 16),
            ("&#", ";", 10),
        ];
        if let Some((prefix, end, radix)) = spec
            .into_iter()
            .find(|(prefix, _, _)| rest.starts_with(prefix))
        {
            rest = &rest[prefix.len()..];
            let n = if !end.is_empty() {
                rest.find(end).ok_or("缺少结束符")?
            } else if prefix == "\\x" {
                2
            } else if prefix == "U+" {
                rest.bytes()
                    .take_while(u8::is_ascii_hexdigit)
                    .take(6)
                    .count()
            } else {
                4
            };
            let v = u32::from_str_radix(rest.get(..n).ok_or("转义不完整")?, radix)
                .map_err(|_| "无效字符")?;
            if v <= 65535 {
                units.push(v as u16)
            } else {
                units.extend_from_slice(
                    char::from_u32(v)
                        .ok_or("码点越界")?
                        .encode_utf16(&mut [0; 2]),
                )
            }
            rest = &rest[n + end.len()..];
        } else {
            let c = rest.chars().next().unwrap();
            units.extend_from_slice(c.encode_utf16(&mut [0; 2]));
            rest = &rest[c.len_utf8()..];
        }
    }
    String::from_utf16(&units).map_err(|_| "无效 UTF-16".into())
}
fn hashes(data: &[u8]) -> String {
    format!(
        "MD5  {:x}\nSHA1  {:x}\nSHA224  {:x}\nSHA256  {:x}\nSHA384  {:x}\nSHA512  {:x}",
        md5::Md5::digest(data),
        sha1::Sha1::digest(data),
        sha2::Sha224::digest(data),
        sha2::Sha256::digest(data),
        sha2::Sha384::digest(data),
        sha2::Sha512::digest(data)
    )
}
pub fn read_file(path: &Path, tool: usize) -> ResultText {
    let meta = path.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() > if tool == 8 { 12 << 20 } else { 32 << 20 } {
        return Err("文件过大或不是普通文件".into());
    }
    let data = std::fs::read(path).map_err(|e| e.to_string())?;
    match tool {
        8 => qr(&data),
        3 => Ok(hashes(&data)),
        0 => Ok(STANDARD.encode(data)),
        _ => String::from_utf8(data).map_err(|_| "请选择 UTF-8 文本".into()),
    }
}
fn qr(bytes: &[u8]) -> ResultText {
    if bytes.len() > 12 << 20 {
        return Err("图片不能超过 12 MiB".into());
    }
    let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| e.to_string())?;
    let mut limits = image::Limits::default();
    limits.max_alloc = Some(128 << 20);
    limits.max_image_width = Some(12000);
    limits.max_image_height = Some(12000);
    reader.limits(limits);
    let im = reader.decode().map_err(|e| e.to_string())?;
    let im = if im.width().max(im.height()) > 2400 {
        im.thumbnail(2400, 2400)
    } else {
        im
    };
    let mut prepared = rqrr::PreparedImage::prepare(im.to_luma8());
    let texts: Vec<_> = prepared
        .detect_grids()
        .into_iter()
        .filter_map(|g| g.decode().ok().map(|(_, s)| s))
        .collect();
    if texts.is_empty() {
        Err("未识别到二维码".into())
    } else {
        Ok(texts.join("\n"))
    }
}
pub fn convert(tool: usize, mode: usize, input: &str) -> ResultText {
    if input.len() > 1024 * 1024 && tool != 8 {
        return Err("文本超过 1 MiB，请使用文件导入".into());
    }
    let s = input.trim();
    match tool {
        0 if mode == 0 => Ok(STANDARD.encode(input)),
        0 => String::from_utf8(
            STANDARD
                .decode(
                    s.split_once(";base64,")
                        .map_or(s, |(_, b)| b)
                        .split_whitespace()
                        .collect::<String>(),
                )
                .map_err(|_| "无效 Base64")?,
        )
        .map_err(|_| "解码内容不是 UTF-8 文本".into()),
        1 => date(s, mode == 1),
        2 => {
            let id = if s.is_empty() {
                uuid::Uuid::new_v4()
            } else {
                uuid::Uuid::parse_str(s).map_err(|_| "UUID 格式错误")?
            };
            let out = format!("{}\n{}\n{{{}}}", id, id.simple(), id);
            Ok(if mode == 1 { out.to_uppercase() } else { out })
        }
        3 => {
            let h = hashes(input.as_bytes());
            Ok(if mode == 1 { h.to_uppercase() } else { h })
        }
        4 if mode == 0 => Ok(utf8_percent_encode(input, URL_SAFE).to_string()),
        4 => percent_decode_str(input)
            .decode_utf8()
            .map(|s| s.into_owned())
            .map_err(|_| "URL 编码错误".into()),
        5 => {
            if s.len() > 4096 {
                return Err("数值太长".into());
            }
            let text = s.trim_start_matches(['-', '+']);
            let (b, digits) = match text.get(..2) {
                Some("0x" | "0X") => (16, &text[2..]),
                Some("0b" | "0B") => (2, &text[2..]),
                Some("0o" | "0O") => (8, &text[2..]),
                _ => (MODES[5][mode].parse().unwrap(), text),
            };
            let mut n =
                num_bigint::BigInt::parse_bytes(digits.as_bytes(), b).ok_or("数字与进制不匹配")?;
            if s.starts_with('-') {
                n = -n
            }
            Ok([2, 8, 10, 16, 36]
                .map(|b| format!("{b} 进制  {}", n.to_str_radix(b).to_uppercase()))
                .join("\n"))
        }
        6 => match mode {
            0 => Ok(input
                .encode_utf16()
                .map(|c| format!("\\u{c:04X}"))
                .collect()),
            1 => unescape(input),
            2 => Ok(input
                .chars()
                .map(|c| format!("U+{:04X}", c as u32))
                .collect::<Vec<_>>()
                .join(" ")),
            _ => Ok(input.chars().map(|c| format!("&#{};", c as u32)).collect()),
        },
        7 => json(s, mode),
        8 => {
            let encoded = s.split_once(";base64,").map_or(s, |(_, d)| d);
            if encoded.len() > 16 << 20 {
                return Err("图片过大".into());
            }
            qr(&STANDARD
                .decode(encoded)
                .map_err(|_| "请拖入图片或输入 Base64 图片")?)
        }
        _ => Err("无效工具".into()),
    }
}
fn json(s: &str, mode: usize) -> ResultText {
    let s = s.trim_start_matches('\u{feff}');
    if mode == 2 {
        return Ok(Value::String(s.into()).to_string());
    }
    let val: Value = serde_json::from_str(s).map_err(|e| e.to_string())?;
    fn tree(v: &Value, key: &str, depth: usize, out: &mut String) {
        out.push_str(&"  ".repeat(depth));
        out.push_str(key);
        match v {
            Value::Array(a) => {
                out.push_str(&format!(" [{}]\n", a.len()));
                for (i, c) in a.iter().enumerate() {
                    tree(c, &i.to_string(), depth + 1, out)
                }
            }
            Value::Object(m) => {
                out.push_str(&format!(" ({} fields)\n", m.len()));
                for (k, c) in m {
                    tree(c, k, depth + 1, out)
                }
            }
            _ => out.push_str(&format!(": {v}\n")),
        }
    }
    fn xml(v: &Value) -> String {
        fn esc(s: &str) -> String {
            s.replace('&', "&amp;")
                .replace('<', "&lt;")
                .replace('>', "&gt;")
                .replace('"', "&quot;")
        }
        match v {
            Value::Array(a) => a
                .iter()
                .map(|c| format!("<item>{}</item>", xml(c)))
                .collect(),
            Value::Object(m) => m
                .iter()
                .map(|(k, c)| format!("<field name=\"{}\">{}</field>", esc(k), xml(c)))
                .collect(),
            _ => esc(v.as_str().unwrap_or(&v.to_string())),
        }
    }
    fn schema(v: &Value) -> Value {
        use serde_json::json;
        match v {
            Value::Array(a) => {
                json!({"type":"array","items":a.first().map(schema).unwrap_or(json!({}))})
            }
            Value::Object(m) => {
                json!({"type":"object","properties":m.iter().map(|(k,c)|(k.clone(),schema(c))).collect::<serde_json::Map<_,_>>()})
            }
            _ => {
                json!({"type":if v.is_string(){"string"}else if v.is_boolean(){"boolean"}else if v.is_null(){"null"}else{"number"}})
            }
        }
    }
    fn typed(v: &Value) -> String {
        match v {
            Value::Array(a) => format!(
                "Array<{}>",
                a.first().map(typed).unwrap_or("unknown".into())
            ),
            Value::Object(m) => format!(
                "{{ {} }}",
                m.iter()
                    .map(|(k, c)| format!("{}: {}", Value::String(k.clone()), typed(c)))
                    .collect::<Vec<_>>()
                    .join("; ")
            ),
            _ => schema(v)["type"].as_str().unwrap().into(),
        }
    }
    // Reflow only whitespace outside JSON strings. Using Value::to_string here would
    // change original key ordering, duplicate keys and decimal/integer spellings.
    fn layout(s: &str, pretty: bool) -> String {
        let mut out = String::new();
        let mut quoted = false;
        let mut slash = false;
        let mut depth = 0usize;
        let mut prev = ' ';
        for c in s.chars() {
            if quoted {
                out.push(c);
                if slash {
                    slash = false
                } else if c == '\\' {
                    slash = true
                } else if c == '"' {
                    quoted = false
                }
                continue;
            }
            if c.is_whitespace() {
                continue;
            }
            let closing = matches!(c, ']' | '}');
            if closing {
                depth = depth.saturating_sub(1)
            }
            if pretty && (prev == ',' || (closing != matches!(prev, '[' | '{'))) {
                out.push('\n');
                out.push_str(&"  ".repeat(depth));
            }
            out.push(c);
            if c == ':' && pretty {
                out.push(' ')
            }
            if matches!(c, '[' | '{') {
                depth += 1
            }
            if c == '"' {
                quoted = true
            }
            prev = c;
        }
        out
    }
    Ok(match mode {
        0 | 1 => layout(s, mode == 0),
        3 => val.as_str().ok_or("请输入 JSON 字符串")?.to_owned(),
        4 => {
            let mut out = String::new();
            tree(&val, "$", 0, &mut out);
            out
        }
        5 => {
            let rows = val.as_array().ok_or("请输入对象数组")?;
            let cols = rows
                .iter()
                .filter_map(Value::as_object)
                .flat_map(|m| m.keys())
                .collect::<std::collections::BTreeSet<_>>();
            if rows.len().saturating_mul(cols.len()) > 100000 || cols.is_empty() {
                return Err("表格过大或缺少列".into());
            }
            fn quote(s: &str) -> String {
                format!(
                    "\"{}{}\"",
                    if s.starts_with(['=', '+', '-', '@']) {
                        "'"
                    } else {
                        ""
                    },
                    s.replace('"', "\"\"")
                )
            }
            let mut lines = vec![cols.iter().map(|c| quote(c)).collect::<Vec<_>>().join(",")];
            for row in rows {
                lines.push(
                    cols.iter()
                        .map(|k| {
                            row.get(k.as_str())
                                .map(|v| quote(v.as_str().unwrap_or(&v.to_string())))
                                .unwrap_or_default()
                        })
                        .collect::<Vec<_>>()
                        .join(","),
                )
            }
            lines.join("\r\n")
        }
        6 => format!("<root>{}</root>", xml(&val)),
        7 => serde_json::to_string_pretty(&schema(&val)).map_err(|e| e.to_string())?,
        8 => format!("export type Root = {};", typed(&val)),
        9 => format!(
            "import json\ndata = json.loads({})",
            Value::String(val.to_string())
        ),
        _ => serde_json::to_string_pretty(&val).map_err(|e| e.to_string())?,
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn codec_roundtrips() {
        for t in [0, 4, 6] {
            let s = "a /中文 🐱";
            assert_eq!(convert(t, 1, &convert(t, 0, s).unwrap()).unwrap(), s)
        }
        assert!(convert(6, 1, "\\uD800").is_err());
        assert!(convert(0, 1, "?").is_err());
    }
    #[test]
    fn numeric_and_dates() {
        assert!(convert(5, 0, "-0xff").unwrap().contains("-255"));
        assert!(convert(1, 1, "1700000000").unwrap().contains("2023-11-14"));
        assert!(convert(1, 1, "2023-11-14 22:13:20")
            .unwrap()
            .contains("1700000000"));
    }
    #[test]
    fn json_large_id() {
        let sample = r#"{"id":9007199254740993}"#;
        assert_eq!(convert(7, 1, sample).unwrap(), sample);
        let raw = r#"{"z":-0,"a":[5.00e-7,"x, y",{}]}"#;
        assert_eq!(convert(7, 1, &convert(7, 0, raw).unwrap()).unwrap(), raw);
        assert!(convert(7, 0, "{").is_err());
        assert!(convert(7, 8, sample).unwrap().contains("number"));
    }
    #[test]
    fn uuid_hash_qr() {
        assert!(uuid::Uuid::parse_str(convert(2, 0, "").unwrap().lines().next().unwrap()).is_ok());
        assert!(convert(3, 0, "abc")
            .unwrap()
            .contains("900150983cd24fb0d6963f7d28e17f72"));
        assert!(qr(b"not an image").is_err());
        assert_eq!(
            qr(include_bytes!("fixture.png")).unwrap(),
            "Tools3000-QR-1217"
        );
    }
}
