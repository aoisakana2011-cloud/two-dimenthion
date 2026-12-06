#pragma once
#include <algorithm>
#include <optional>
#include <regex>
#include <string>
#include <vector>

namespace dialogue_text {
struct Glyph { std::string text; std::vector<std::string> styles; std::string ruby; int rubyId=0; bool rubyLeft=false; };
struct Document { std::vector<Glyph> glyphs; std::string text; std::vector<std::string> issues; };
struct Style { std::string key, end; };
inline bool begins(const std::string& s, const std::string& prefix) { return s.rfind(prefix,0)==0; }
inline std::vector<std::string> characters(const std::string& s) {
    std::vector<std::string> result;
    for (size_t i=0;i<s.size();) { const auto c=static_cast<unsigned char>(s[i]); const size_t n=c<128?1:(c&224)==192?2:(c&240)==224?3:4; result.push_back(s.substr(i,n)); i+=n; }
    return result;
}
inline unsigned codepoint(const std::string& s) {
    const auto lead=static_cast<unsigned char>(s[0]); unsigned cp=lead<128?lead:lead&((1<<(7-int(s.size())))-1);
    for(size_t i=1;i<s.size();i++) cp=(cp<<6)|(static_cast<unsigned char>(s[i])&63);
    return cp;
}
inline int scriptKind(const std::string& s) {
    const auto c=codepoint(s);
    if ((c>=0x3400&&c<=0x9fff)||(c>=0x20000&&c<=0x323af)||c==0x4edd||c==0x3005||c==0x3006||c==0x3007||c==0x30f6) return 1;
    if(c>=0x3041&&c<=0x3096) return 2;
    if((c>=0x30a1&&c<=0x30fa)||c==0x30fc||(c>=0xff66&&c<=0xff9f)) return 3;
    if((c>='a'&&c<='z')||(c>='A'&&c<='Z')||(c>=0xc0&&c<=0x24f&&c!=0xd7&&c!=0xf7)) return 4;
    return 0;
}
inline std::optional<Style> styleFor(std::string value) {
    const bool left=begins(value,"左に"); const std::string name=left?value.substr(std::string("左に").size()):value;
    const std::vector<std::string> dots={"傍点","白ゴマ傍点","丸傍点","白丸傍点","黒三角傍点","白三角傍点","二重丸傍点","蛇の目傍点","ばつ傍点"};
    const std::vector<std::string> lines={"傍線","二重傍線","鎖線","破線","波線"};
    for(size_t i=0;i<dots.size();i++) if(name==dots[i]) return Style{"dot-"+std::to_string(i)+(left?"-left":""),value};
    for(size_t i=0;i<lines.size();i++) if(name==lines[i]) return Style{"line-"+std::to_string(i)+(left?"-left":""),value};
    if(left) return std::nullopt;
    const std::vector<std::pair<std::string,std::string>> simple={{"太字","bold"},{"斜体","italic"},{"上付き小文字","sup"},{"下付き小文字","sub"},{"行右小書き","sup"},{"行左小書き","sub"},{"罫囲み","box"},{"横組み","horizontal"},{"縦中横","horizontal"}};
    for(const auto& item:simple) if(name==item.first) return Style{item.second,name};
    const auto separator=name.find("段階");
    if(separator!=std::string::npos) {
        const auto ending=name.substr(separator+std::string("段階").size());
        if(ending!="大きな文字"&&ending!="小さな文字") return std::nullopt;
        const auto digits=characters(name.substr(0,separator)); int level=0; if(digits.empty()) return std::nullopt;
        for(const auto& digit:digits) { auto c=codepoint(digit); if(c>=0xff10&&c<=0xff19)c-=0xfee0; if(c<'0'||c>'9')return std::nullopt; level=std::min(100,level*10+int(c-'0')); }
        if(level>0)return Style{"size-"+std::string(ending=="大きな文字"?"up-":"down-")+std::to_string(std::min(3,level)),ending};
    }
    return std::nullopt;
}
inline Document parse(const std::string& source) {
    Document doc; std::vector<Style> stack; int rubyId=0;
    const auto append=[&](const std::string& value) { for(const auto& text:characters(value)) { Glyph g; g.text=text; for(const auto& style:stack)g.styles.push_back(style.key); doc.glyphs.push_back(g); } };
    const auto annotate=[&](size_t start,size_t end,const std::string& reading,bool left=false) { ++rubyId; for(auto j=start;j<end;j++){doc.glyphs[j].ruby=reading;doc.glyphs[j].rubyId=rubyId;doc.glyphs[j].rubyLeft=left;} };
    const auto rangeFor=[&](const std::string& target)->std::optional<std::pair<size_t,size_t>> {
        const auto chars=characters(target); if(chars.empty()||chars.size()>doc.glyphs.size())return std::nullopt;
        for(size_t n=doc.glyphs.size()-chars.size()+1;n>0;n--) {const size_t start=n-1;bool match=true;for(size_t j=0;j<chars.size();j++)if(doc.glyphs[start+j].text!=chars[j]){match=false;break;}if(match)return std::pair{start,start+chars.size()};}
        return std::nullopt;
    };
    const std::regex reference("^「(.+)」(の左に|に|は)(.+)$"), readingPattern("^「(.+)」の(ルビ|注記)$");
    for(size_t i=0;i<source.size();) {
        if(source.compare(i,std::string("［＃").size(),"［＃")==0) {
            const auto end=source.find("］",i+std::string("［＃").size());
            if(end!=std::string::npos&&source.substr(i,end-i).find('\n')==std::string::npos) {
                const auto raw=source.substr(i,end+std::string("］").size()-i), command=source.substr(i+std::string("［＃").size(),end-i-std::string("［＃").size());
                const auto close=begins(command,"ここで")?command.substr(std::string("ここで").size()):command;
                if(!stack.empty()&&close==stack.back().end+"終わり"){stack.pop_back();i+=raw.size();continue;}
                std::smatch ref;
                if(std::regex_match(command,ref,reference)) {
                    const auto range=rangeFor(ref[1]); const bool left=ref[2]=="の左に";
                    const auto style=styleFor((left?std::string("左に"):std::string{})+ref[3].str()); std::smatch reading; const auto detail=ref[3].str();
                    if(range&&style){for(auto j=range->first;j<range->second;j++)doc.glyphs[j].styles.push_back(style->key);i+=raw.size();continue;}
                    if(range&&std::regex_match(detail,reading,readingPattern)&&std::all_of(doc.glyphs.begin()+range->first,doc.glyphs.begin()+range->second,[](const auto& glyph){return glyph.ruby.empty();})){annotate(range->first,range->second,reading[1],left);i+=raw.size();continue;}
                } else {
                    const auto style=styleFor(begins(command,"ここから")?command.substr(std::string("ここから").size()):command);
                    if(style&&(source.find("［＃"+style->end+"終わり］",end)!=std::string::npos||source.find("［＃ここで"+style->end+"終わり］",end)!=std::string::npos)){stack.push_back(*style);i+=raw.size();continue;}
                }
                doc.issues.push_back(raw);append(raw);i+=raw.size();continue;
            }
        }
        if(source.compare(i,std::string("｜").size(),"｜")==0) {
            const auto open=source.find("《",i+3),end=source.find("》",open==std::string::npos?source.size():open+3);
            const auto middle=open==std::string::npos?std::string{}:source.substr(i+3,end==std::string::npos?0:end-i-3);
            if(open!=std::string::npos&&open>i+3&&end!=std::string::npos&&end>open+3&&middle.find('\n')==std::string::npos&&middle.find("［")==std::string::npos&&middle.find("｜")==std::string::npos){const auto start=doc.glyphs.size();append(source.substr(i+3,open-i-3));annotate(start,doc.glyphs.size(),source.substr(open+3,end-open-3));i=end+3;continue;}
        }
        if(source.compare(i,3,"《")==0&&!doc.glyphs.empty()) {
            const auto end=source.find("》",i+3);const auto kind=scriptKind(doc.glyphs.back().text);
            if(kind&&doc.glyphs.back().ruby.empty()&&end!=std::string::npos&&end>i+3&&source.substr(i+3,end-i-3).find('\n')==std::string::npos){auto start=doc.glyphs.size()-1;while(start>0&&doc.glyphs[start-1].ruby.empty()&&scriptKind(doc.glyphs[start-1].text)==kind)start--;annotate(start,doc.glyphs.size(),source.substr(i+3,end-i-3));i=end+3;continue;}
        }
        const auto c=static_cast<unsigned char>(source[i]); const size_t n=c<128?1:(c&224)==192?2:(c&240)==224?3:4; append(source.substr(i,n));i+=n;
    }
    for(const auto& glyph:doc.glyphs)doc.text+=glyph.text;
    return doc;
}
}
