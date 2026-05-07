拉取大模型音色列表
<span id=".6LCD6K-V"></span>
## 调试
<APILink link="https://api.volcengine.com/api-explorer/?action=ListSpeakers&groupName=%E9%9F%B3%E8%89%B2&serviceCode=speech_saas_prod&version=2025-05-20" description="API Explorer 您可以通过 API Explorer 在线发起调用，无需关注签名生成过程，快速获取调用结果。"></APILink>
<span id=".6K-35rGC5Y-C5pWw"></span>
## 请求参数
下方仅列出该接口特有的请求参数和部分公共参数。更多信息请见[公共参数](https://www.volcengine.com/docs/6369/67268)。


**Action** <span data-label="purple">string</span> %%require%% `示例值：ListSpeakers`
要执行的操作，取值：ListSpeakers。


**Version** <span data-label="purple">string</span> %%require%% `示例值：2025-05-20`
API的版本，取值：2025\-05\-20。


**ResourceIDs** <span data-label="purple">string[]</span> %%require%% `示例值：seed-tts-2.0`
获取不同模型版本对应的音色，seed\-tts\-1.0或者seed\-tts\-2.0


**VoiceTypes** <span data-label="purple">string[]</span> `可选` `示例值：zh_female_tianmeitaozi_mars_bigtts`
对应的音色id


**Page** <span data-label="purple">integer</span> `可选` `示例值：1`
当前页码


**Limit** <span data-label="purple">integer</span> `可选` `示例值：30`
页大小


&nbsp;
<span id=".6L-U5Zue5Y-C5pWw"></span>
## 返回参数
下方仅列出本接口特有的返回参数。更多信息请参见[返回结构](https://www.volcengine.com/docs/6369/80336)。


**Total** <span data-label="purple">integer</span> `示例值：1000`
音色总个数


**Speakers** <span data-label="purple">object[]</span> `示例值：参考下文示例`
音色列表

**VoiceType** <span data-label="purple">string</span> `示例值：zh_female_tianmeitaozi_mars_bigtts`
在tts接口里面用的音色


**Name** <span data-label="purple">string</span> `示例值：甜美桃子`
音色名


**Avatar** <span data-label="purple">string</span>
音色头像


**Gender** <span data-label="purple">string</span> `示例值：女`
性别


**Age** <span data-label="purple">string</span> `示例值：青年`
年龄


**Categories** <span data-label="purple">object[]</span>
分类信息

**Categories** <span data-label="purple">string[]</span> `示例值：多语种`
分类信息，比如["多语种", "中文"] 或 ["多情感", "普通", "快乐"]



**NormalLabels** <span data-label="purple">string[]</span> `示例值：热门`
普通标签


**SpecialLabels** <span data-label="purple">string[]</span> `示例值：抖音同款`
特殊标签


**TrialURL** <span data-label="purple">string</span> `示例值：https://www.volcengine.com/`
试听链接


**ShortTrialURL** <span data-label="purple">string</span>
短试听链接


**Languages** <span data-label="purple">object[]</span>
语言信息

**Language** <span data-label="purple">string</span> `示例值：zh-cn`
语言


**Text** <span data-label="purple">string</span> `示例值：你看那片云像不像棉花糖？我们一起去追它好不好？`
试听链接所对应的文本


**Flag** <span data-label="purple">string</span> `示例值：🇨🇳`
旗



**Emotions** <span data-label="purple">object[]</span>
情感信息

**Icon** <span data-label="purple">string</span> `示例值：😡`
情感图标


**Label** <span data-label="purple">string</span> `示例值：生气`
情感


**Value** <span data-label="purple">string</span> `示例值：angry`
情感标识



**Description** <span data-label="purple">string</span> `示例值：温柔的知心姐姐，对人耐心，总能用暖意化解他人烦恼。`
描述


**ResourceID** <span data-label="purple">string</span> `示例值：seed-tts-2.0`
音色对应的模型版本



&nbsp;
<span id=".6K-35rGC56S65L6L"></span>
## 请求示例
```text
POST /?Action=ListSpeakers&Version=2025-05-20 HTTP/1.1
Host: https://open.volcengineapi.com
Content-Type: application/json; charset=UTF-8
X-Date: 20260105T072305Z
X-Content-Sha256: 287e874e******d653b44d21e
Authorization: HMAC-SHA256 Credential=Adfks******wekfwe/20260105/cn-beijing/speech_saas_prod/request, SignedHeaders=host;x-content-sha256;x-date, Signature=47a7d934ff7b37c03938******cd7b8278a40a1057690c401e92246a0e41085f

{
  "ResourceIDs": [
    "seed-tts-2.0"
  ],
  "VoiceTypes": [
    "zh_female_tianmeitaozi_mars_bigtts"
  ],
  "Page": 1,
  "Limit": "30"
}
```

<span id=".6L-U5Zue56S65L6L"></span>
## 返回示例
```text
{
  "ResponseMetadata": {
    "RequestId": "20260105152308152031019124E4D2DA",
    "Action": "ListSpeakers",
    "Version": "2025-05-20",
    "Service": "speech_saas_prod",
    "Region": "cn-beijing"
  },
  "Result": {
    "Total": 1000,
    "Speakers": [
      {
        "VoiceType": "zh_female_tianmeitaozi_mars_bigtts",
        "Name": "甜美桃子",
        "Avatar": "https://lf3-static.bytednsdoc.com/obj/eden-cn/lm_hz_ihsph/ljhwZthlaukjlkulzlp/portal/bigtts/avatar/开朗姐姐.png",
        "Gender": "女",
        "Age": "青年",
        "Categories": [
          {
            "Categories": [
              "多语种"
            ]
          }
        ],
        "NormalLabels": [
          "热门"
        ],
        "SpecialLabels": [
          "抖音同款"
        ],
        "TrialURL": "https://www.volcengine.com/",
        "ShortTrialURL": "Ta",
        "Languages": [
          {
            "Language": "zh-cn",
            "Text": "你看那片云像不像棉花糖？我们一起去追它好不好？",
            "Flag": "🇨🇳"
          }
        ],
        "Emotions": [
          {
            "Icon": "😡",
            "Label": "生气",
            "Value": "angry"
          }
        ],
        "Description": "温柔的知心姐姐，对人耐心，总能用暖意化解他人烦恼。",
        "ResourceID": "seed-tts-2.0"
      }
    ]
  }
}
```

<span id=".6ZSZ6K-v56CB"></span>
## 错误码
下表为您列举了该接口与业务逻辑相关的错误码。公共错误码请参见[公共错误码](https://www.volcengine.com/docs/6369/68677)文档。

|状态码 |错误码 |错误信息 |说明 |
|---|---|---|---|
|400 |InvalidParameter |The specified parameter %s is invalid. | |
|500 |InternalError |The request has failed due to an unknown error. | |



