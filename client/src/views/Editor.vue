<template>
  <div class="editor-container">
    <div class="editor-body">
      <!-- Left Sidebar (30%) -->
      <aside class="editor-sidebar">
        <!-- Top Header -->
        <div class="sidebar-header">
          <div class="logo-area">
            <img src="@/assets/vue.svg" alt="Logo" class="app-logo" />
          </div>
          <div class="back-btn" @click="goBackToScript">
            <el-icon><ArrowLeft /></el-icon> 返回策划
          </div>
          <div class="project-title">{{ projectTitle }}</div>
        </div>

        <!-- Shot Label -->
        <div class="shot-label-row">
          <div class="shot-tag">■ 分镜{{ currentShotId }}</div>
        </div>

        <!-- Function Panel -->
        <div class="function-panel">
          <!-- Left Tabs -->
          <div class="sidebar-tabs">
            <div 
              v-for="tab in tabs" 
              :key="tab.id"
              class="tab-item"
              :class="{ active: currentTab === tab.id }"
              @click="currentTab = tab.id"
            >
              <el-icon><component :is="tab.icon" /></el-icon>
              <span>{{ tab.name }}</span>
            </div>
          </div>
          
          <!-- Right Content Panel -->
          <div class="sidebar-content">
            <div v-if="currentTab === 'visual'" class="panel-content visual-mode">
              <!-- Chat Message List -->
              <div ref="chatMessageContainerRef" class="chat-message-container" @scroll="handleChatScroll">
                <template v-for="msg in chatMessages" :key="msg.id">
                  
                  <!-- AI Message -->
                  <div v-if="msg.role === 'ai'" class="message-row ai">
                    <div class="chat-header">
                      <el-avatar :size="24" src="https://cube.elemecdn.com/0/88/03b0d39583f48206768a7534e55bcpng.png" />
                      <span class="chat-name">Seko</span>
                    </div>
                    
                    <div class="message-content">
                      <!-- Initial Prompt Card -->
                      <div v-if="msg.prompt" class="content-card text-card">
                        <div class="card-header">
                          <el-icon><Picture /></el-icon>
                          <span>图片提示词</span>
                        </div>
                        <div class="prompt-text">{{ msg.prompt }}</div>
                      </div>

                      <!-- Text Reply -->
                      <div v-if="msg.content" class="ai-text-reply">{{ msg.content }}</div>

                      <!-- Image/Video Results -->
                      <div v-if="msg.images" class="images-grid">
                        <div 
                          v-for="img in msg.images" 
                          :key="img.id" 
                          class="content-card image-card"
                          @click="handlePreview(img)"
                        >
                          <video
                            v-if="img.type === 'video'"
                            :src="img.url"
                            class="card-img card-video"
                            preload="metadata"
                            muted
                            playsinline
                            controlslist="nodownload noplaybackrate noremoteplayback nofullscreen"
                            disablepictureinpicture
                            disableremoteplayback
                            x-webkit-airplay="deny"
                            @contextmenu.prevent
                          ></video>
                          <el-image
                            v-else
                            :src="img.url"
                            fit="contain"
                            :preview-src-list="[img.url]"
                            :initial-index="0"
                            class="card-img"
                          />
                          <!-- Play Icon Overlay for Video -->
                          <div v-if="img.type === 'video'" class="video-play-overlay">
                             <el-icon><VideoPlay /></el-icon>
                          </div>
                          
                          <div class="card-actions" @click.stop>
                            <el-button
                              type="primary"
                              size="small"
                              plain
                              class="apply-btn"
                              :loading="applyingMaterialId === img.id"
                              @click="handleApplyMaterialToShot(img)"
                            >
                              应用至分镜
                            </el-button>
                            <el-button
                              v-if="img.type !== 'video'"
                              type="primary"
                              size="small"
                              class="select-btn"
                              :class="{ 'is-selected': isMaterialSelectedInShot(img) }"
                              @click="handleSelectMaterial(img)"
                            >
                              <el-icon><Check /></el-icon> {{ isMaterialSelectedInShot(img) ? '已选中' : '选中素材' }}
                            </el-button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  <!-- User Message -->
                  <div v-else class="message-row user">
                    <div class="user-bubble">{{ msg.content }}</div>
                  </div>

                </template>
              </div>

              <!-- Bottom Input Area -->
              <div class="bottom-interaction-area">
                <div class="edit-input-wrapper">
                  <div class="input-container" :class="{ 'has-thumb': showSelectedMaterial }">
                    <!-- Selected Material Thumbnail -->
                    <div v-if="showSelectedMaterial" class="input-thumb">
                      <el-image :src="currentSelectedMaterial?.url" fit="cover" />
                    </div>

                    <el-input 
                      ref="editInputRef"
                      type="textarea" 
                      :rows="3" 
                      :placeholder="visualEditMode === 'lip-sync' ? '人物在说话' : '输入你想要对当前画面修改的内容'" 
                      v-model="editPrompt"
                      class="custom-textarea"
                      resize="none"
                      @input="handleEditPromptInput"
                      @click="handleEditPromptInput"
                      @keyup="handleEditPromptInput"
                      @keydown.enter.prevent="handleSend"
                    />

                    <div
                      v-if="mentionDropdownVisible && mentionFilteredCandidates.length > 0"
                      class="mention-dropdown"
                      :style="mentionDropdownStyle"
                    >
                      <div
                        v-for="item in mentionFilteredCandidates"
                        :key="`${item.scope}-${item.name}`"
                        class="mention-item"
                        @mousedown.prevent="handlePickMention(item)"
                      >
                        <el-avatar :size="24" :src="item.url" />
                        <div class="mention-meta">
                          <span class="mention-name">{{ item.name }}</span>
                          <span class="mention-scope">{{ item.scope === 'role' ? '角色' : '场景' }}</span>
                        </div>
                      </div>
                    </div>
                    
                    <div class="input-actions">
                      <el-select v-model="visualEditMode" size="small" class="mode-select" :teleported="false">
                        <el-option label="对话改图" value="chat" />
                        <el-option label="视频生成" value="video" />
                        <el-option label="对口型" value="lip-sync" />
                        <el-option label="文本生图" value="text-to-image" />
                      </el-select>
                      <el-popover
                        v-if="visualEditMode === 'video'"
                        v-model:visible="videoSettingPopoverVisible"
                        placement="top-start"
                        trigger="click"
                        :show-arrow="false"
                        popper-class="video-settings-popover"
                        :offset="8"
                      >
                        <template #reference>
                          <el-button text class="video-settings-btn">设置</el-button>
                        </template>
                        <div class="video-settings-panel">
                          <div class="video-settings-title">视频时长</div>
                          <el-radio-group v-model="videoDurationMode" class="video-duration-group">
                            <el-radio-button
                              v-for="item in videoDurationOptions"
                              :key="item.value"
                              :label="item.value"
                            >
                              {{ item.label }}
                            </el-radio-button>
                          </el-radio-group>
                        </div>
                      </el-popover>
                      
                      <el-button type="primary" circle :icon="Top" class="send-btn" @click="handleSend" />
                    </div>
                  </div>
                </div>
              </div>
            </div>
            
            <div v-else-if="currentTab === 'voice'" class="panel-content voice-mode">
              <h3>配音</h3>
              
              <div class="voice-form">
                <div class="form-group">
                  <label>台词</label>
                  <div class="lyrics-box">
                    <div ref="lyricsEditorWrapRef" class="lyrics-editor-wrap">
                      <div
                        ref="lyricsEditorRef"
                        class="lyrics-editor"
                        contenteditable="true"
                        @input="handleLyricsInput"
                        @click="handleLyricsEditorClick"
                        @keyup="saveLyricsSelectionRange"
                        @mouseup="saveLyricsSelectionRange"
                      ></div>
                      <div
                        v-if="pausePopoverVisible"
                        ref="pausePopoverRef"
                        class="pause-popover"
                        :style="pausePopoverStyle"
                        @click.stop
                      >
                        <div class="pause-popover-actions">
                          <button type="button" class="pause-popover-btn" @click="handlePauseStepAdjust(-1)">−</button>
                          <input
                            v-model="pausePopoverInput"
                            class="pause-popover-input"
                            inputmode="decimal"
                            @blur="applyPausePopoverInput"
                            @keydown.enter.prevent="applyPausePopoverInput"
                          />
                          <span class="pause-popover-unit">秒</span>
                          <button type="button" class="pause-popover-btn" @click="handlePauseStepAdjust(1)">+</button>
                        </div>
                      </div>
                    </div>
                    <div class="lyrics-controls">
                      <div class="control-left">
                        <span class="control-btn" :class="{ disabled: shotVoicePreviewRequesting }" @click="handleToggleCurrentShotVoicePreview">
                          <el-icon :class="{ 'is-loading': shotVoicePreviewRequesting }"><component :is="currentShotVoicePreviewIcon" /></el-icon>
                          {{ currentShotVoicePreviewText }}
                        </span>
                        <span class="control-btn" :class="{ disabled: shotVoicePreviewRequesting || voiceConfirmRequesting }" @click="handleInsertPauseSegment">
                          <el-icon><Timer /></el-icon>
                          停顿
                        </span>
                      </div>
                      <div class="control-right">
                        {{ estimatedVoiceSummary }}
                      </div>
                    </div>
                  </div>
                </div>

                <div class="form-group">
                  <label>角色</label>
                  <el-select v-model="voiceCharacter" class="full-width">
                    <el-option
                      v-for="item in voiceCharacterOptions"
                      :key="item"
                      :label="item"
                      :value="item"
                    />
                  </el-select>
                </div>

                <div class="form-group">
                  <div class="group-header">
                    <label>音色</label>
                    <el-checkbox v-model="voiceApplyTimbre">应用到角色全部对话</el-checkbox>
                  </div>
                  <div class="timbre-selector">
                    <span class="timbre-play-btn" :class="{ disabled: !!timbreSampleRequestingName }" @click="handleToggleCurrentTimbreSamplePreview">
                      <el-icon :class="{ 'is-loading': isCurrentTimbreSampleRequesting }"><component :is="currentTimbreSampleIcon" /></el-icon>
                    </span>
                    <div class="timbre-meta">
                      <span class="current-timbre">{{ voiceTimbre }}</span>
                      <span class="current-timbre-desc">{{ currentTimbreDesc }}</span>
                    </div>
                    <el-button link type="primary" class="change-btn" @click="openVoiceTimbreDialog">
                      <el-icon><Switch /></el-icon>
                    </el-button>
                  </div>
                </div>

                <div class="form-group" v-if="voiceEmotionOptions.length > 0">
                  <div class="timbre-selector emotion-selector">
                    <div class="timbre-meta">
                      <span class="current-timbre">情绪：{{ currentEmotionLabel || '默认' }}</span>
                      <span class="current-timbre-desc">点击下拉选择配音情绪</span>
                    </div>
                    <el-select v-model="voiceEmotion" class="emotion-select-window" placeholder="请选择情绪" :teleported="false">
                      <el-option
                        v-for="item in voiceEmotionOptions"
                        :key="item.value"
                        :label="item.label"
                        :value="item.value"
                      />
                    </el-select>
                  </div>
                </div>

                <div class="form-group">
                  <div class="group-header">
                    <label>音量</label>
                    <el-checkbox v-model="voiceApplyVolume">应用到角色全部对话</el-checkbox>
                  </div>
                  <el-slider v-model="voiceVolume" :min="0.5" :max="2.0" :step="0.1" :format-tooltip="formatVoiceSpeedTooltip" />
                  <span class="slider-value">{{ voiceVolume.toFixed(1) }}x</span>
                </div>

                <div class="form-group">
                  <div class="group-header">
                    <label>语速</label>
                    <el-checkbox v-model="voiceApplySpeed">应用到角色全部对话</el-checkbox>
                  </div>
                  <el-slider v-model="voiceSpeed" :min="0.5" :max="2.0" :step="0.1" :format-tooltip="formatVoiceSpeedTooltip" />
                  <span class="slider-value">{{ voiceSpeed.toFixed(1) }}x</span>
                </div>

                <div class="form-footer">
                  <el-button type="primary" class="confirm-btn" :loading="voiceConfirmRequesting" @click="handleConfirmVoiceChanges">确认修改</el-button>
                </div>
              </div>
              <VoiceSelectorDialog
                v-model="voiceTimbreDialogVisible"
                title="选择音色"
                :voices="voiceDialogOptions"
                :loading="voiceDialogLoading"
                :load-error="voiceDialogLoadError"
                :selected-voice-id="voiceTimbreDraftId"
                :previewing-voice-id="voiceDialogPreviewingId"
                :requesting-voice-id="voiceDialogRequestingId"
                @refresh="loadVoiceProfiles(true)"
                @select="handleVoiceDialogSelect"
                @toggle-preview="handleVoiceDialogPreview"
                @confirm="confirmVoiceTimbreSelection"
                @closed="handleVoiceDialogClosed"
              />
            </div>
            
            <div v-else-if="currentTab === 'music'" class="panel-content music-mode">
              <!-- Music Header -->
              <div class="chat-shot-header">
                <span>音乐</span>
              </div>

              <!-- Music Chat Area -->
              <div class="chat-message-container">
                <template v-for="msg in musicChatMessages" :key="msg.id">
                  <!-- AI Music Card -->
                  <div v-if="msg.role === 'ai' && msg.music" class="music-card-wrapper">
                    <div class="music-card">
                      <div class="card-top">
                        <div class="music-icon">
                           <el-icon><VideoPlay /></el-icon>
                        </div>
                        <div class="music-info">
                          <span class="music-title">{{ msg.music.title }}</span>
                          <el-icon class="note-icon"><Headset /></el-icon>
                        </div>
                        <el-checkbox v-model="msg.selected" class="select-checkbox" />
                      </div>
                      <div class="card-bottom">
                        <div class="progress-bar"></div>
                        <span class="duration">{{ msg.music.duration }}</span>
                      </div>
                    </div>
                  </div>
                </template>
              </div>

              <!-- Music Input Area -->
              <div class="bottom-interaction-area">
                <div class="music-input-wrapper">
                  <el-input 
                    v-model="musicInput"
                    type="textarea"
                    :rows="4"
                    placeholder="描述你想生成的音乐"
                    resize="none"
                    class="music-textarea"
                  />
                  <div class="input-footer">
                    <div class="upload-btn">
                      <el-icon><Paperclip /></el-icon> 本地上传
                    </div>
                    <el-button size="small" class="go-btn" @click="handleSendMusic">GO</el-button>
                  </div>
                </div>
              </div>
            </div>

          </div>
        </div>
      </aside>

      <!-- Right Preview Area (70%) -->
      <main class="preview-area">
        <!-- Top Bar -->
        <div class="preview-header">
          <div class="spacer"></div>
          <el-popover
            v-model:visible="exportMenuVisible"
            placement="bottom"
            :width="200"
            trigger="click"
            popper-class="export-popover"
            :show-arrow="false"
            :offset="8"
          >
            <template #reference>
              <el-button class="export-btn" type="primary" plain round>
                导出视频 <el-icon class="el-icon--right"><Download /></el-icon>
              </el-button>
            </template>
            <div class="export-options">
              <div class="option-item">
                <span>视频水印</span>
                <el-switch v-model="watermarkEnabled" size="small" />
              </div>
              <div class="option-divider"></div>
              <el-button class="export-action-btn" text @click="handleExportAction('full_video')">
                导出完整视频
              </el-button>
              <el-button class="export-action-btn" text @click="handleExportAction('all_shots')">
                导出全部分镜
              </el-button>
            </div>
          </el-popover>
        </div>

        <div class="preview-main">
          <!-- Canvas -->
          <div class="canvas-container">
            <div ref="canvasWrapperRef" class="canvas-wrapper">
              <video
                v-if="currentShot?.mediaType === 'video'"
                :key="`preview-video-${currentShot?.id}-${currentShot?.thumb}`"
                ref="previewVideoRef"
                :src="currentShot?.thumb || ''"
                muted
                playsinline
                preload="metadata"
                controlslist="nodownload noplaybackrate noremoteplayback nofullscreen"
                disablepictureinpicture
                disableremoteplayback
                x-webkit-airplay="deny"
                @contextmenu.prevent
                @loadedmetadata="handlePreviewVideoLoadedMetadata"
                class="preview-content preview-video-content"
              ></video>
               <el-image 
                v-else
                :src="currentShot?.thumb || ''" 
                fit="contain"
                class="preview-content"
              />
              <div v-if="currentShot && currentShot.status !== 'done'" class="shot-status-badge" :class="currentShot.status">
                {{ shotStatusText(currentShot.status) }}
              </div>
              <div
                v-if="subtitleEnabled && !!subtitlePreviewText"
                class="preview-subtitle"
                :style="subtitlePreviewStyle"
              >
                {{ subtitlePreviewText }}
              </div>
              <!-- Lip Sync Overlay Mock -->
              <div class="lip-sync-overlay" v-if="visualEditMode === 'lip-sync'">
                 <div class="face-marker"></div>
              </div>
            </div>
            
            <!-- Floating Right Thumbnail -->
            <div class="history-material-panel">
              <div class="history-material-title">历史素材</div>
              <button
                v-if="showHistoryMaterialArrows"
                class="history-nav-btn"
                :class="{ disabled: !canScrollHistoryUp }"
                :disabled="!canScrollHistoryUp"
                @click="scrollHistoryMaterials('up')"
              >
                <el-icon><ArrowUp /></el-icon>
              </button>
              <div ref="historyMaterialListRef" class="history-material-list" @scroll="updateHistoryMaterialScrollState">
                <div
                  v-for="item in historyMaterials"
                  :key="item.id"
                  class="history-material-item"
                  :class="{ active: isShotAppliedMaterial(item), applying: applyingMaterialId === item.id }"
                  @click="handleHistoryMaterialClick(item)"
                >
                  <video
                    v-if="item.type === 'video'"
                    :src="item.url"
                    class="history-material-thumb history-material-video-thumb"
                    preload="metadata"
                    muted
                    playsinline
                    controlslist="nodownload noplaybackrate noremoteplayback nofullscreen"
                    disablepictureinpicture
                    disableremoteplayback
                    x-webkit-airplay="deny"
                    @contextmenu.prevent
                  ></video>
                  <el-image v-else :src="item.url" fit="cover" class="history-material-thumb" />
                  <div v-if="item.type === 'video'" class="history-material-video-mask">
                    <el-icon><VideoPlay /></el-icon>
                  </div>
                  <div v-if="item.type === 'video'" class="history-material-video-badge">视频</div>
                </div>
              </div>
              <button
                v-if="showHistoryMaterialArrows"
                class="history-nav-btn"
                :class="{ disabled: !canScrollHistoryDown }"
                :disabled="!canScrollHistoryDown"
                @click="scrollHistoryMaterials('down')"
              >
                <el-icon><ArrowDown /></el-icon>
              </button>
            </div>
          </div>
        </div>

        <!-- Bottom Timeline -->
        <footer class="timeline-footer">
          <div class="timeline-controls">
            <div class="expand-btn">
              <el-button class="custom-btn expand" size="small" @click="handleExpandList">
                <el-icon><Menu /></el-icon> 展开列表
              </el-button>
            </div>
            
            <div class="play-center">
              <el-button circle class="play-btn" size="large" @click="handleTogglePreviewPlayback">
                <el-icon><component :is="previewPlaybackIcon" /></el-icon>
              </el-button>
              <span class="time-display">{{ previewPlaybackTimeText }}</span>
            </div>
            
            <div class="right-controls">
              <div class="subtitle-toggle">
                <span class="subtitle-toggle-label">字幕</span>
                <el-switch v-model="subtitleEnabled" />
              </div>
              <div class="batch-btn">
                <el-button class="custom-btn batch" size="small" @click="handleBatchConvertFromTimeline">
                  批量转视频 <el-icon class="el-icon--right"><Refresh /></el-icon>
                </el-button>
              </div>
            </div>
          </div>
          
          <div ref="timelineTrackViewportRef" class="timeline-track">
             <div class="track-scroll-container">
               <div
                class="track-indicator"
                :class="{ dragging: timelineIndicatorDragging }"
                :style="trackIndicatorStyle"
              >
                <button
                  type="button"
                  class="track-indicator-handle"
                  @pointerdown.prevent="handleTrackIndicatorPointerDown"
                ></button>
              </div>
               <div 
                v-for="(shot, index) in shots" 
                :key="shot.id"
                class="track-item"
                :class="{ active: currentShotId === shot.id, generating: shot.status === 'generating', failed: shot.status === 'failed' }"
                @click="handleTimelineShotClick(shot.id)"
              >
                <video
                  v-if="shot.mediaType === 'video'"
                  :src="shot.thumb"
                  class="track-thumb track-video-thumb"
                  preload="metadata"
                  muted
                  playsinline
                  controlslist="nodownload noplaybackrate noremoteplayback nofullscreen"
                  disablepictureinpicture
                  disableremoteplayback
                  x-webkit-airplay="deny"
                  @contextmenu.prevent
                ></video>
                <el-image v-else :src="shot.thumb" fit="cover" class="track-thumb" />
                <div class="shot-info">
                   <span class="shot-name">分镜{{ index + 1 }}</span>
                   <span class="shot-icon">{{ shotStatusText(shot.status) }}</span>
                </div>
              </div>
             </div>
          </div>
        </footer>

        <!-- Expanded Shot List Overlay -->
        <transition name="slide-up">
          <div v-if="isShotListExpanded" class="shot-list-overlay">
            <div class="overlay-header">
              <div class="header-left" @click="isShotListExpanded = false">
                <span>收起</span>
                <el-icon><ArrowDown /></el-icon>
              </div>
              <div class="header-right">
                <el-button 
                  v-if="selectedShotIds.length > 0 || isShotListExpanded" 
                  class="select-all-btn" 
                  text 
                  @click="toggleSelectAll"
                >
                  {{ selectedShotIds.length === shots.length ? '取消全选' : '全选' }}
                </el-button>
                <el-button class="custom-btn batch" size="small" @click="handleBatchConvertAction">
                  批量转视频 <el-icon class="el-icon--right"><Refresh /></el-icon>
                </el-button>
              </div>
            </div>
            
            <div class="shot-grid-container">
              <div 
                v-for="(shot, index) in shots" 
                :key="shot.id"
                class="shot-grid-item"
                :class="{ active: currentShotId === shot.id, selected: selectedShotIds.includes(shot.id), generating: shot.status === 'generating', failed: shot.status === 'failed' }"
                @click="toggleShotSelection(shot.id)"
              >
                <div class="grid-thumb-wrapper">
                  <video
                    v-if="shot.mediaType === 'video'"
                    :src="shot.thumb"
                    class="grid-thumb grid-video-thumb"
                    preload="metadata"
                    muted
                    playsinline
                    controlslist="nodownload noplaybackrate noremoteplayback nofullscreen"
                    disablepictureinpicture
                    disableremoteplayback
                    x-webkit-airplay="deny"
                    @contextmenu.prevent
                  ></video>
                  <el-image v-else :src="shot.thumb" fit="cover" class="grid-thumb" />
                  <div class="selected-border" v-if="selectedShotIds.includes(shot.id)">
                    <div class="check-mark"><el-icon><Select /></el-icon></div>
                  </div>
                </div>
                <div class="grid-info">
                  <span class="grid-name">分镜{{ index + 1 }}</span>
                  <span class="grid-status">{{ shotStatusText(shot.status) }}</span>
                </div>
              </div>
            </div>
          </div>
        </transition>
      </main>
    </div>
  </div>

  <!-- Video Preview Dialog -->
  <el-dialog
    v-model="previewVisible"
    width="800px"
    align-center
    destroy-on-close
    class="video-preview-dialog"
    :show-close="false"
    @close="handleClosePreview"
  >
    <div class="video-preview-container">
      <video 
        :src="previewVideoUrl" 
        controls 
        autoplay 
        style="width: 100%; height: auto; display: block; max-height: 80vh;"
      ></video>
      <div class="close-btn" @click="handleClosePreview">
        <el-icon><Close /></el-icon>
      </div>
    </div>
  </el-dialog>

  <!-- Batch Convert Dialog -->
  <el-dialog
    v-model="batchConvertVisible"
    width="400px"
    align-center
    class="batch-convert-dialog"
    :show-close="false"
  >
    <template #header>
      <div class="dialog-title">批量转视频</div>
    </template>
    
    <div class="convert-form">
      <div class="form-item">
        <label>视频时长</label>
        <el-select v-model="batchVideoDurationMode">
          <el-option label="根据配音时长 (自动剪裁)" value="auto" />
          <el-option label="固定 5秒" value="5s" />
        </el-select>
      </div>
      
      <div class="form-item info">
        <label>分镜数量</label>
        <span class="value">{{ selectedShotIds.length }}</span>
      </div>
      
      <div class="form-item info">
        <label>积分消耗</label>
        <span class="value">{{ selectedShotIds.length * 15 }}</span>
      </div>
    </div>
    
    <template #footer>
      <div class="dialog-footer">
        <el-button @click="batchConvertVisible = false">取消</el-button>
        <el-button type="primary" @click="batchConvertVisible = false">确认</el-button>
      </div>
    </template>
  </el-dialog>

  <el-dialog
    v-model="exportProgressVisible"
    width="420px"
    align-center
    class="export-progress-dialog"
    :show-close="!exportInFlight"
    :close-on-click-modal="!exportInFlight"
    :close-on-press-escape="!exportInFlight"
    @closed="handleExportDialogClosed"
  >
    <template #header>
      <div class="dialog-title">导出进度</div>
    </template>
    <div class="export-progress-content">
      <div class="export-progress-top">
        <span class="export-action-text">{{ exportActionText }}</span>
        <el-tag
          size="small"
          :type="exportProgressTagType"
          effect="dark"
          class="export-status-tag"
        >
          {{ exportProgressStatusText }}
        </el-tag>
      </div>
      <div class="export-progress-message">{{ exportProgressMessage }}</div>
      <el-progress
        :percentage="exportProgressPercent"
        :status="exportProgressBarStatus"
        :stroke-width="10"
        :show-text="true"
      />
    </div>
    <template #footer>
      <div class="dialog-footer">
        <el-button v-if="!exportInFlight" @click="exportProgressVisible = false">关闭</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import axios from '../utils/request'
import VoiceSelectorDialog from '../components/script/VoiceSelectorDialog.vue'
import { useScriptPlanningStore, type ScriptPlanningShot } from '../stores/scriptPlanning'
import { 
  ArrowLeft, 
  Download, 
  Picture, 
  Microphone, 
  Headset, 
  VideoPlay,
  VideoPause,
  Loading,
  Top,
  Refresh,
  Menu,
  Check,
  Close,
  Switch,
  Paperclip,
  ArrowUp,
  ArrowDown,
  Select
} from '@element-plus/icons-vue'

type ShotStatus = 'pending' | 'generating' | 'done' | 'failed'
type SubtitleTimelineItem = {
  startMs: number
  endMs: number
  text: string
}
type EditorShot = {
  id: number
  thumb: string
  mediaType: 'image' | 'video'
  prompt: string
  videoPrompt: string
  voiceText: string
  voiceCharacter: string
  voiceTimbre: string
  voiceEmotion: string
  voiceSpeed: number
  voiceVolume: number
  audioUrl: string
  audioError: string
  subtitleTimeline: SubtitleTimelineItem[]
  duration: number
  status: ShotStatus
  error?: string
}
type ExportActionType = 'full_video' | 'all_shots'
type ExportRequestPayload = {
  project_id: string
  version_id: string
  export_type: ExportActionType
  export_started_at: string
  watermark_enabled: boolean
}
type ExportProgressStatus = 'idle' | 'submitting' | 'processing' | 'completed' | 'failed'

type EmotionOption = {
  label: string
  value: string
}

type SpeakerProfile = {
  id: string
  name: string
  voiceType: string
  avatar: string
  tags: string
  description: string
  gender: string
  age: string
  language: string
  categories: string[]
  emotions: EmotionOption[]
  trialUrl: string
}

type VoiceSegment =
  | { id: string; type: 'text'; text: string }
  | { id: string; type: 'pause'; ms: number }

const formatVoiceSpeedTooltip = (val: number) => `${val}x`
const route = useRoute()
const router = useRouter()
const scriptPlanningStore = useScriptPlanningStore()
const storyboardRequesting = ref(false)
const ratioToSize: Record<string, { width: number; height: number }> = {
  '4:3': { width: 2304, height: 1728 },
  '3:4': { width: 1728, height: 2304 },
  '16:9': { width: 2560, height: 1440 },
  '9:16': { width: 1440, height: 2560 }
}
const projectTitle = computed(() => scriptPlanningStore.projectName || '分镜编辑')

const tabs = [
  { id: 'visual', name: '画面', icon: Picture },
  { id: 'voice', name: '配音', icon: Microphone },
  { id: 'music', name: '音乐', icon: Headset }
]

const currentTab = ref('visual')
const visualEditMode = ref('chat')
const editPrompt = ref('')
const subtitleEnabled = ref(true)
const canvasWrapperRef = ref<HTMLDivElement | null>(null)
const subtitleMaxWidth = ref(0)
const subtitleBottomOffset = ref(30)
let subtitleResizeObserver: ResizeObserver | null = null
const currentShotId = ref(1)
const isShotListExpanded = ref(false)
const selectedShotIds = ref<number[]>([])
const batchConvertVisible = ref(false)
const batchVideoDurationMode = ref('auto')
const videoDurationMode = ref<'5s' | '10s'>('5s')
const videoDurationOptions = [
  { value: '5s' as const, label: '5秒', frames: 121 },
  { value: '10s' as const, label: '10秒', frames: 241 }
]
const videoSettingPopoverVisible = ref(false)
const exportMenuVisible = ref(false)
const exportProgressVisible = ref(false)
const exportProgressStatus = ref<ExportProgressStatus>('idle')
const exportProgressMessage = ref('等待导出')
const exportProgressPercent = ref(0)
const exportTaskId = ref('')
const exportRequesting = ref(false)
const exportPollingTimer = ref<number | null>(null)
const exportPollingVersion = ref(0)
const currentExportAction = ref<ExportActionType | ''>('')
const exportInFlight = computed(() => {
  return exportRequesting.value || ['submitting', 'processing'].includes(exportProgressStatus.value)
})
const exportProgressStatusText = computed(() => {
  if (exportProgressStatus.value === 'submitting') return '提交中'
  if (exportProgressStatus.value === 'processing') return '处理中'
  if (exportProgressStatus.value === 'completed') return '已完成'
  if (exportProgressStatus.value === 'failed') return '失败'
  return '等待中'
})
const exportProgressTagType = computed(() => {
  if (exportProgressStatus.value === 'completed') return 'success'
  if (exportProgressStatus.value === 'failed') return 'danger'
  if (exportProgressStatus.value === 'processing') return 'warning'
  return 'info'
})
const exportProgressBarStatus = computed(() => {
  if (exportProgressStatus.value === 'completed') return 'success'
  if (exportProgressStatus.value === 'failed') return 'exception'
  return ''
})
const exportActionText = computed(() => {
  if (currentExportAction.value === 'full_video') return '导出完整视频'
  if (currentExportAction.value === 'all_shots') return '导出全部分镜'
  return '导出任务'
})

// Voice Tab State
const voiceText = ref('')
const voiceDuration = ref('--')
const voiceCharacter = ref('旁白')
const voiceTimbre = ref('未配置音色')
const voiceEmotion = ref('')
const voiceTimbreDialogVisible = ref(false)
const voiceTimbreDraftId = ref('')
const voiceDialogLoading = ref(false)
const voiceDialogLoadError = ref('')
const voiceApplyTimbre = ref(false)
const voiceVolume = ref(1.0)
const voiceApplyVolume = ref(false)
const voiceSpeed = ref(1.0)
const voiceApplySpeed = ref(false)
const voiceConfirmRequesting = ref(false)
const currentShotVoiceAudio = ref<HTMLAudioElement | null>(null)
const currentPlayingShotId = ref<number | null>(null)
const currentPlayingTimbreName = ref('')
const shotVoicePreviewRequesting = ref(false)
const timbreSampleRequestingName = ref('')
const shotPreviewGeneratedShotId = ref<number | null>(null)
const shotPreviewGeneratedDraftKey = ref('')
const shotPreviewGeneratedAudioUrl = ref('')
const voiceTimbreOptions = ref<SpeakerProfile[]>([])
const speakerProfileByName = ref<Record<string, SpeakerProfile>>({})
const voiceSegments = ref<VoiceSegment[]>([])
const lyricsEditorWrapRef = ref<HTMLDivElement | null>(null)
const lyricsEditorRef = ref<HTMLDivElement | null>(null)
const pausePopoverRef = ref<HTMLDivElement | null>(null)
const pausePopoverVisible = ref(false)
const pausePopoverLeft = ref(0)
const pausePopoverTop = ref(0)
const pausePopoverSegmentId = ref('')
const pausePopoverInput = ref('0.5')
const lyricsSavedRange = ref<Range | null>(null)
const PAUSE_STEP_MS = 500
const MAX_TOTAL_PAUSE_MS = 10000
const PAUSE_MARKER_REGEX = /\[停顿\s*([0-9]+(?:\.[0-9]+)?)s\]/g
const SSML_BREAK_REGEX = /<break\s+time\s*=\s*"([^"]+)"\s*\/>/gi
const visibleVoiceText = computed(() => {
  return voiceSegments.value
    .filter(segment => segment.type === 'text')
    .map(segment => segment.text)
    .join('')
})
const totalPauseMs = computed(() => {
  return voiceSegments.value.reduce((sum, segment) => {
    if (segment.type !== 'pause') return sum
    return sum + segment.ms
  }, 0)
})
const voiceCharCount = computed(() => `${String(visibleVoiceText.value || '').trim().length}/240`)
const estimatedVoiceSeconds = computed(() => {
  const text = String(visibleVoiceText.value || '')
  const punctuationMatches = text.match(/[，。！？；：、…,.!?;:]/g) || []
  const punctuationCount = punctuationMatches.length
  const textWithoutPunctuation = text.replace(/[，。！？；：、…,.!?;:\s]/g, '')
  const textSeconds = textWithoutPunctuation.length / 5
  const speedScale = clampScaleValue(Number(voiceSpeed.value), 1.0)
  const spokenSeconds = (textSeconds + punctuationCount) / speedScale
  const pauseSeconds = totalPauseMs.value / 1000
  return Math.max(0, spokenSeconds + pauseSeconds)
})
const estimatedVoiceSummary = computed(() => {
  const seconds = Math.max(0, Math.round(estimatedVoiceSeconds.value))
  return `约 ${seconds}s 音频 ${voiceCharCount.value}`
})
const pausePopoverStyle = computed(() => ({
  left: `${pausePopoverLeft.value}px`,
  top: `${pausePopoverTop.value}px`
}))
const voiceEmotionOptions = computed(() => {
  const key = String(voiceTimbre.value || '').trim()
  if (!key) return [] as EmotionOption[]
  return speakerProfileByName.value[key]?.emotions || []
})
const currentEmotionLabel = computed(() => {
  const val = String(voiceEmotion.value || '').trim()
  if (!val) return ''
  const hit = voiceEmotionOptions.value.find(item => item.value === val)
  return hit?.label || val
})
const currentTimbreDesc = computed(() => {
  const key = String(voiceTimbre.value || '').trim()
  if (!key) return '未同步音色标签'
  const profile = speakerProfileByName.value[key]
  if (!profile) return '未同步音色标签'
  return [profile.gender, profile.age, profile.language].filter(Boolean).join('|') || '未同步音色标签'
})
const voiceDialogOptions = computed(() => voiceTimbreOptions.value)
const voiceDialogPreviewingId = computed(() => {
  const current = String(currentPlayingTimbreName.value || '').trim()
  if (!current) return null
  const matched = voiceTimbreOptions.value.find(item => item.name === current)
  return matched?.id || null
})
const voiceDialogRequestingId = computed(() => {
  const current = String(timbreSampleRequestingName.value || '').trim()
  if (!current) return null
  const matched = voiceTimbreOptions.value.find(item => item.name === current)
  return matched?.id || null
})

const createVoiceSegmentId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`

const mergeNeighborTextSegments = (segments: VoiceSegment[]) => {
  const merged: VoiceSegment[] = []
  for (const segment of segments) {
    if (segment.type === 'text') {
      const prev = merged[merged.length - 1]
      if (prev && prev.type === 'text') {
        prev.text += segment.text
      } else {
        merged.push({ id: createVoiceSegmentId(), type: 'text', text: segment.text })
      }
      continue
    }
    merged.push({ id: segment.id || createVoiceSegmentId(), type: 'pause', ms: segment.ms })
  }
  if (merged.length < 1) {
    merged.push({ id: createVoiceSegmentId(), type: 'text', text: '' })
  }
  return merged
}

const formatPauseSeconds = (ms: number) => {
  const seconds = Math.max(PAUSE_STEP_MS, Math.round(ms / PAUSE_STEP_MS) * PAUSE_STEP_MS) / 1000
  if (Math.abs(seconds - Math.round(seconds)) < 0.0001) return String(Math.round(seconds))
  return seconds.toFixed(1).replace(/\.0$/, '')
}

const formatPauseChipText = (ms: number) => `停顿${formatPauseSeconds(ms)}s`

const parsePauseTimeToMs = (raw: string) => {
  const value = String(raw || '').trim().toLowerCase()
  if (!value) return null
  if (value.endsWith('ms')) {
    const ms = Number(value.slice(0, -2))
    if (!Number.isFinite(ms) || ms <= 0) return null
    return Math.round(ms)
  }
  if (value.endsWith('s')) {
    const seconds = Number(value.slice(0, -1))
    if (!Number.isFinite(seconds) || seconds <= 0) return null
    return Math.round(seconds * 1000)
  }
  const seconds = Number(value)
  if (!Number.isFinite(seconds) || seconds <= 0) return null
  return Math.round(seconds * 1000)
}

const decodeXmlEntities = (value: string) => {
  return String(value || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, '\'')
    .replace(/&amp;/g, '&')
}

const escapeXmlText = (value: string) => {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

const parseVoiceTextToSegments = (rawInput: string) => {
  const raw = String(rawInput || '')
  const fromSsml = raw.includes('<break') || /^<speak[\s>]/i.test(raw.trim())
  const source = fromSsml
    ? raw.replace(/^<speak[^>]*>/i, '').replace(/<\/speak>\s*$/i, '')
    : raw
  const pattern = fromSsml ? SSML_BREAK_REGEX : PAUSE_MARKER_REGEX
  pattern.lastIndex = 0
  const segments: VoiceSegment[] = []
  let cursor = 0
  let matched: RegExpExecArray | null = null
  while ((matched = pattern.exec(source)) !== null) {
    const start = matched.index
    if (start > cursor) {
      const text = source.slice(cursor, start)
      segments.push({
        id: createVoiceSegmentId(),
        type: 'text',
        text: fromSsml ? decodeXmlEntities(text) : text
      })
    }
    const pauseRaw = fromSsml ? String(matched[1] || '') : `${String(matched[1] || '')}s`
    const parsedMs = parsePauseTimeToMs(pauseRaw)
    if (parsedMs !== null) {
      const normalizedMs = Math.max(PAUSE_STEP_MS, Math.round(parsedMs / PAUSE_STEP_MS) * PAUSE_STEP_MS)
      segments.push({ id: createVoiceSegmentId(), type: 'pause', ms: normalizedMs })
    } else {
      segments.push({
        id: createVoiceSegmentId(),
        type: 'text',
        text: matched[0]
      })
    }
    cursor = start + matched[0].length
  }
  if (cursor < source.length) {
    const tailText = source.slice(cursor)
    segments.push({
      id: createVoiceSegmentId(),
      type: 'text',
      text: fromSsml ? decodeXmlEntities(tailText) : tailText
    })
  }
  return mergeNeighborTextSegments(segments)
}

const serializeSegmentsToStorageText = (segments: VoiceSegment[]) => {
  const parts: string[] = []
  for (const segment of segments) {
    if (segment.type === 'text') {
      parts.push(segment.text)
      continue
    }
    parts.push(`[停顿${formatPauseSeconds(segment.ms)}s]`)
  }
  return parts.join('')
}

const buildSsmlFromSegments = (segments: VoiceSegment[]) => {
  const parts: string[] = []
  for (const segment of segments) {
    if (segment.type === 'text') {
      parts.push(escapeXmlText(segment.text))
      continue
    }
    parts.push(`<break time="${segment.ms}ms"/>`)
  }
  return `<speak>${parts.join('')}</speak>`
}

const createPauseChipNode = (segmentId: string, pauseMs: number) => {
  const chip = document.createElement('span')
  chip.className = 'pause-chip'
  chip.dataset.segmentId = segmentId
  chip.dataset.pauseMs = String(pauseMs)
  chip.contentEditable = 'false'
  const icon = document.createElement('span')
  icon.className = 'pause-chip-icon'
  icon.textContent = '🕒'
  const text = document.createElement('span')
  text.className = 'pause-chip-text'
  text.textContent = formatPauseChipText(pauseMs)
  chip.appendChild(icon)
  chip.appendChild(text)
  return chip
}

const renderVoiceSegmentsToEditor = () => {
  const editor = lyricsEditorRef.value
  if (!editor) return
  editor.innerHTML = ''
  for (const segment of voiceSegments.value) {
    if (segment.type === 'text') {
      editor.appendChild(document.createTextNode(segment.text))
      continue
    }
    const chip = createPauseChipNode(segment.id, segment.ms)
    editor.appendChild(chip)
  }
}

const syncVoiceDraftFromSegments = (segments: VoiceSegment[]) => {
  const merged = mergeNeighborTextSegments(segments)
  voiceSegments.value = merged
  voiceText.value = serializeSegmentsToStorageText(merged)
}

const collectSegmentsFromEditorNode = (node: Node, bucket: VoiceSegment[]) => {
  if (node.nodeType === Node.TEXT_NODE) {
    bucket.push({ id: createVoiceSegmentId(), type: 'text', text: node.textContent || '' })
    return
  }
  if (!(node instanceof HTMLElement)) return
  if (node.classList.contains('pause-chip')) {
    const msRaw = Number(node.dataset.pauseMs || '')
    const normalizedMs = Number.isFinite(msRaw)
      ? Math.max(PAUSE_STEP_MS, Math.round(msRaw / PAUSE_STEP_MS) * PAUSE_STEP_MS)
      : PAUSE_STEP_MS
    bucket.push({
      id: String(node.dataset.segmentId || createVoiceSegmentId()),
      type: 'pause',
      ms: normalizedMs
    })
    return
  }
  if (node.tagName === 'BR') {
    bucket.push({ id: createVoiceSegmentId(), type: 'text', text: '\n' })
    return
  }
  const children = Array.from(node.childNodes)
  for (const child of children) {
    collectSegmentsFromEditorNode(child, bucket)
  }
}

const collectSegmentsFromEditorDom = () => {
  const editor = lyricsEditorRef.value
  if (!editor) return mergeNeighborTextSegments([])
  const bucket: VoiceSegment[] = []
  for (const child of Array.from(editor.childNodes)) {
    collectSegmentsFromEditorNode(child, bucket)
  }
  return mergeNeighborTextSegments(bucket)
}

const closePausePopover = () => {
  pausePopoverVisible.value = false
  pausePopoverSegmentId.value = ''
  const editor = lyricsEditorRef.value
  if (!editor) return
  editor.querySelectorAll('.pause-chip.is-active').forEach(node => node.classList.remove('is-active'))
}

const updatePausePopoverPosition = (chip: HTMLElement) => {
  const wrap = lyricsEditorWrapRef.value
  if (!wrap) return
  const wrapRect = wrap.getBoundingClientRect()
  const chipRect = chip.getBoundingClientRect()
  pausePopoverLeft.value = Math.max(0, chipRect.left - wrapRect.left)
  pausePopoverTop.value = Math.max(0, chipRect.bottom - wrapRect.top + 8)
}

const findPauseChipBySegmentId = (segmentId: string) => {
  const editor = lyricsEditorRef.value
  if (!editor || !segmentId) return null
  return editor.querySelector(`.pause-chip[data-segment-id="${segmentId}"]`) as HTMLElement | null
}

const openPausePopoverForChip = (chip: HTMLElement) => {
  const segmentId = String(chip.dataset.segmentId || '').trim()
  const pauseMs = Number(chip.dataset.pauseMs || '')
  if (!segmentId || !Number.isFinite(pauseMs)) {
    closePausePopover()
    return
  }
  pausePopoverSegmentId.value = segmentId
  pausePopoverInput.value = formatPauseSeconds(pauseMs)
  updatePausePopoverPosition(chip)
  const editor = lyricsEditorRef.value
  if (editor) {
    editor.querySelectorAll('.pause-chip.is-active').forEach(node => node.classList.remove('is-active'))
  }
  chip.classList.add('is-active')
  pausePopoverVisible.value = true
}

const updatePauseChipDuration = (nextMs: number) => {
  const segmentId = String(pausePopoverSegmentId.value || '').trim()
  if (!segmentId) return false
  const chip = findPauseChipBySegmentId(segmentId)
  if (!chip) {
    closePausePopover()
    return false
  }
  const prevMs = Number(chip.dataset.pauseMs || '')
  if (!Number.isFinite(prevMs)) return false
  const normalizedMs = Math.max(PAUSE_STEP_MS, Math.round(nextMs / PAUSE_STEP_MS) * PAUSE_STEP_MS)
  const nextTotal = totalPauseMs.value - prevMs + normalizedMs
  if (nextTotal > MAX_TOTAL_PAUSE_MS) {
    ElMessage.warning('停顿总时长不能超过10秒')
    return false
  }
  chip.dataset.pauseMs = String(normalizedMs)
  const textNode = chip.querySelector('.pause-chip-text')
  if (textNode) textNode.textContent = formatPauseChipText(normalizedMs)
  syncVoiceDraftFromSegments(collectSegmentsFromEditorDom())
  pausePopoverInput.value = formatPauseSeconds(normalizedMs)
  updatePausePopoverPosition(chip)
  return true
}

const applyPausePopoverInput = () => {
  const parsedSeconds = Number(String(pausePopoverInput.value || '').trim())
  if (!Number.isFinite(parsedSeconds) || parsedSeconds <= 0) {
    ElMessage.warning('请输入大于0的停顿秒数')
    return
  }
  const targetMs = Math.max(PAUSE_STEP_MS, Math.round(parsedSeconds * 2) * PAUSE_STEP_MS)
  updatePauseChipDuration(targetMs)
}

const handlePauseStepAdjust = (direction: 1 | -1) => {
  const segmentId = String(pausePopoverSegmentId.value || '').trim()
  if (!segmentId) return
  const chip = findPauseChipBySegmentId(segmentId)
  if (!chip) {
    closePausePopover()
    return
  }
  const currentMs = Number(chip.dataset.pauseMs || '')
  if (!Number.isFinite(currentMs)) return
  const nextMs = Math.max(PAUSE_STEP_MS, currentMs + direction * PAUSE_STEP_MS)
  updatePauseChipDuration(nextMs)
}

const ensureEditorSelection = () => {
  const editor = lyricsEditorRef.value
  if (!editor) return null
  const selection = window.getSelection()
  if (!selection) return null
  if (selection.rangeCount > 0 && editor.contains(selection.anchorNode)) {
    return selection.getRangeAt(0)
  }
  const range = document.createRange()
  range.selectNodeContents(editor)
  range.collapse(false)
  selection.removeAllRanges()
  selection.addRange(range)
  return range
}

const saveLyricsSelectionRange = () => {
  const editor = lyricsEditorRef.value
  if (!editor) {
    lyricsSavedRange.value = null
    return
  }
  const selection = window.getSelection()
  if (!selection || selection.rangeCount < 1) return
  const range = selection.getRangeAt(0)
  if (!editor.contains(range.startContainer) || !editor.contains(range.endContainer)) return
  lyricsSavedRange.value = range.cloneRange()
}

const restoreLyricsSelectionRange = () => {
  const editor = lyricsEditorRef.value
  const selection = window.getSelection()
  if (!editor || !selection) return null
  const saved = lyricsSavedRange.value
  if (saved && editor.contains(saved.startContainer) && editor.contains(saved.endContainer)) {
    selection.removeAllRanges()
    selection.addRange(saved)
    return saved
  }
  return ensureEditorSelection()
}

const handleInsertPauseSegment = () => {
  if (shotVoicePreviewRequesting.value || voiceConfirmRequesting.value) return
  if (totalPauseMs.value + PAUSE_STEP_MS > MAX_TOTAL_PAUSE_MS) {
    ElMessage.warning('停顿总时长不能超过10秒')
    return
  }
  const editor = lyricsEditorRef.value
  if (!editor) return
  editor.focus()
  const range = restoreLyricsSelectionRange()
  if (!range) return
  const segmentId = createVoiceSegmentId()
  const chip = createPauseChipNode(segmentId, PAUSE_STEP_MS)
  range.deleteContents()
  range.insertNode(chip)
  const selection = window.getSelection()
  if (selection) {
    const cursorRange = document.createRange()
    cursorRange.setStartAfter(chip)
    cursorRange.collapse(true)
    selection.removeAllRanges()
    selection.addRange(cursorRange)
    lyricsSavedRange.value = cursorRange.cloneRange()
  }
  syncVoiceDraftFromSegments(collectSegmentsFromEditorDom())
}

const handleLyricsInput = () => {
  syncVoiceDraftFromSegments(collectSegmentsFromEditorDom())
  saveLyricsSelectionRange()
  const segmentId = String(pausePopoverSegmentId.value || '').trim()
  if (!segmentId) return
  if (!findPauseChipBySegmentId(segmentId)) closePausePopover()
}

const handleLyricsEditorClick = (event: MouseEvent) => {
  saveLyricsSelectionRange()
  const target = event.target as HTMLElement | null
  if (!target) {
    closePausePopover()
    return
  }
  const chip = target.closest('.pause-chip') as HTMLElement | null
  if (!chip) {
    closePausePopover()
    return
  }
  openPausePopoverForChip(chip)
}

const handleGlobalMouseDown = (event: MouseEvent) => {
  if (!pausePopoverVisible.value) return
  const target = event.target as Node | null
  if (!target) return
  if (pausePopoverRef.value?.contains(target)) return
  if (target instanceof HTMLElement && target.closest('.pause-chip')) return
  closePausePopover()
}

const setVoiceTextForEditor = async (rawText: string) => {
  syncVoiceDraftFromSegments(parseVoiceTextToSegments(rawText))
  closePausePopover()
  await nextTick()
  renderVoiceSegmentsToEditor()
  lyricsSavedRange.value = null
}

const buildVoiceSubmitPayload = () => {
  const storageText = String(voiceText.value || '').trim()
  const readableText = String(visibleVoiceText.value || '').trim()
  const hasPause = voiceSegments.value.some(segment => segment.type === 'pause')
  if (!hasPause) {
    return {
      storageText,
      readableText,
      ttsText: readableText,
      textType: 'plain'
    } as const
  }
  return {
    storageText,
    readableText,
    ttsText: buildSsmlFromSegments(voiceSegments.value),
    textType: 'ssml'
  } as const
}

// Music Tab State
interface MusicMessage {
  id: string
  role: 'ai' | 'user'
  music?: {
    title: string
    duration: string
    url: string
  }
  selected?: boolean
}

const musicInput = ref('')
const musicChatMessages = ref<MusicMessage[]>([
  {
    id: '1',
    role: 'ai',
    music: { 
      title: '音乐1', 
      duration: '00:00/3:33', 
      url: '' 
    },
    selected: true
  }
])

const handleSendMusic = () => {
  if (!musicInput.value) return
  // Logic to handle music generation request
  console.log('Generating music:', musicInput.value)
  musicInput.value = ''
}

// Chat & Material State
interface ChatImage {
  id: string
  url: string
  type?: 'image' | 'video'
  generatedAt?: string
}

interface ChatMessage {
  id: string
  role: 'ai' | 'user'
  type?: 'initial' | 'result' | 'status'
  content?: string
  prompt?: string
  images?: ChatImage[]
  createdAt?: string
}

type MentionCandidate = {
  name: string
  scope: 'role' | 'scene'
  url: string
}

const currentSelectedMaterial = ref<ChatImage | null>(null)
const selectedReferenceByShot = ref<Record<number, ChatImage>>({})
const initialMaterialByShot = ref<Record<number, ChatImage>>({})
const applyingMaterialId = ref('')
const previewVideoRef = ref<HTMLVideoElement | null>(null)
const chatMessageContainerRef = ref<HTMLDivElement | null>(null)
const chatAutoScrollLock = ref(true)
const historyMaterialListRef = ref<HTMLDivElement | null>(null)
const canScrollHistoryUp = ref(false)
const canScrollHistoryDown = ref(false)
const editInputRef = ref<any>(null)
const chatHistoryByShot = ref<Record<number, ChatMessage[]>>({})
const chatRequesting = ref(false)
const mentionCandidates = ref<MentionCandidate[]>([])
const mentionDropdownVisible = ref(false)
const mentionQuery = ref('')
const mentionRange = ref<{ start: number; end: number } | null>(null)
const mentionDropdownStyle = ref<Record<string, string>>({})
const storyboardSize = computed(() => {
  const ratio = String(route.query.ratio || '9:16').trim()
  return ratioToSize[ratio] ?? { width: 1440, height: 2560 }
})
const currentAspectRatio = computed(() => {
  const ratio = String(route.query.ratio || '9:16').trim()
  return /^\d+:\d+$/.test(ratio) ? ratio : '9:16'
})
const videoFrames = computed(() => {
  const option = videoDurationOptions.find(item => item.value === videoDurationMode.value) || videoDurationOptions[0]
  return option?.frames ?? 121
})
const mentionCandidateMap = computed(() => {
  const map = new Map<string, MentionCandidate>()
  for (const item of mentionCandidates.value) {
    const key = String(item.name || '').trim()
    if (!key || map.has(key)) continue
    map.set(key, item)
  }
  return map
})
const mentionFilteredCandidates = computed(() => {
  const q = String(mentionQuery.value || '').trim()
  const list = mentionCandidates.value.filter(item => !!item.url)
  if (!q) return list.slice(0, 20)
  return list.filter(item => item.name.includes(q)).slice(0, 20)
})

const isPlaceholderMaterialUrl = (url: string) => {
  return String(url || '').includes('placehold.co')
}

const ensureInitialMaterial = (shotId: number, rawUrl: string) => {
  if (!Number.isFinite(shotId) || shotId <= 0) return
  const url = resolveMediaUrl(String(rawUrl || '').trim())
  if (!url || isPlaceholderMaterialUrl(url)) return
  const current = initialMaterialByShot.value[shotId]
  if (current?.url && !isPlaceholderMaterialUrl(current.url)) return
  initialMaterialByShot.value = {
    ...initialMaterialByShot.value,
    [shotId]: { id: `initial-shot-${shotId}`, url, type: 'image' }
  }
}

const currentShotChatHistory = computed<ChatMessage[]>(() => {
  const shotId = Number(currentShot.value?.id || currentShotId.value)
  if (!Number.isFinite(shotId) || shotId <= 0) return []
  const list = chatHistoryByShot.value[shotId] || []
  return list
    .slice()
    .sort((a, b) => {
      const ta = Number(new Date(String(a.createdAt || '')).getTime())
      const tb = Number(new Date(String(b.createdAt || '')).getTime())
      const va = Number.isFinite(ta) && ta > 0 ? ta : Number.MAX_SAFE_INTEGER
      const vb = Number.isFinite(tb) && tb > 0 ? tb : Number.MAX_SAFE_INTEGER
      if (va !== vb) return va - vb
      const ida = Number(String(a.id || '').match(/(\d+)(?!.*\d)/)?.[1] || Number.MAX_SAFE_INTEGER)
      const idb = Number(String(b.id || '').match(/(\d+)(?!.*\d)/)?.[1] || Number.MAX_SAFE_INTEGER)
      return ida - idb
    })
})
const chatMessages = computed<ChatMessage[]>(() => {
  const shot = currentShot.value
  const prompt = String(shot?.prompt || '').trim()
  const shotId = Number(shot?.id || currentShotId.value)
  const initial = initialMaterialByShot.value[shotId]
  const imageUrl = resolveMediaUrl(String(initial?.url || shot?.thumb || '').trim()) || buildPlaceholderImg(`分镜${shotId}`, '333')
  return [
    {
      id: `initial-${shot?.id || currentShotId.value}`,
      role: 'ai',
      type: 'initial',
      prompt,
      images: [{ id: `shot-image-${shot?.id || currentShotId.value}`, url: imageUrl, type: 'image' }]
    },
    ...currentShotChatHistory.value
  ]
})

const historyMaterials = computed<ChatImage[]>(() => {
  const dedupByUrl = new Map<string, ChatImage & { timestamp: number; order: number }>()
  const list: ChatImage[] = []
  let order = 0
  for (const msg of chatMessages.value) {
    const images = Array.isArray(msg.images) ? msg.images : []
    const isInitial = msg.type === 'initial'
    const createdTime = isInitial ? 0 : Number(new Date(String(msg.createdAt || '')).getTime())
    const baseTimestamp = Number.isFinite(createdTime) && (createdTime > 0 || isInitial) ? createdTime : Number.MAX_SAFE_INTEGER
    for (const item of images) {
      const url = resolveMediaUrl(String(item?.url || '').trim())
      if (!url || url.includes('placehold.co')) continue
      if (dedupByUrl.has(url)) continue
      dedupByUrl.set(url, {
        id: item.id || `history-${order + 1}`,
        url,
        type: item.type === 'video' ? 'video' : 'image',
        generatedAt: isInitial ? '初始生成' : String(msg.createdAt || ''),
        timestamp: baseTimestamp,
        order
      })
      order += 1
    }
  }
  const ordered = Array.from(dedupByUrl.values()).sort((a, b) => {
    if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp
    return a.order - b.order
  })
  for (const item of ordered) {
    list.push({
      id: item.id,
      url: item.url,
      type: item.type,
      generatedAt: item.generatedAt
    })
  }
  return list
})

const showHistoryMaterialArrows = computed(() => historyMaterials.value.length > 5)

const handleSelectMaterial = (img: ChatImage) => {
  if (!currentShot.value) return
  const shotId = Number(currentShot.value.id)
  const picked: ChatImage = {
    id: String(img.id || `selected-${shotId}`),
    url: resolveMediaUrl(String(img.url || '').trim()),
    type: img.type === 'video' ? 'video' : 'image'
  }
  currentSelectedMaterial.value = picked
  selectedReferenceByShot.value = {
    ...selectedReferenceByShot.value,
    [shotId]: picked
  }
}

// Video Preview
const previewVisible = ref(false)
const previewVideoUrl = ref('')

const handlePreview = (img: ChatImage) => {
  if (img.type === 'video') {
    previewVideoUrl.value = img.url
    previewVisible.value = true
  }
  // Images are handled by el-image preview-src-list
}

const handleClosePreview = () => {
  previewVisible.value = false
  previewVideoUrl.value = ''
}

const handlePreviewVideoLoadedMetadata = () => {
  const shot = currentShot.value
  const video = previewVideoRef.value
  if (!shot || shot.mediaType !== 'video' || !video) return
  const duration = Number(video.duration || 0)
  if (Number.isFinite(duration) && duration > 0) {
    shotVideoDurationById.value = {
      ...shotVideoDurationById.value,
      [shot.id]: duration
    }
    shotVideoDurationUrlById.value = {
      ...shotVideoDurationUrlById.value,
      [shot.id]: resolveMediaUrl(String(shot.thumb || '').trim())
    }
  }
  if (!previewPlaybackPlaying.value) {
    const target = Math.max(0, Number(previewPlaybackCurrentTime.value || 0))
    try {
      video.currentTime = target
    } catch {
    }
  }
}

const showSelectedMaterial = computed(() => {
  return ['chat', 'video'].includes(visualEditMode.value) && currentSelectedMaterial.value
})

const isMaterialSelectedInShot = (img: ChatImage) => {
  const current = resolveMediaUrl(String(currentSelectedMaterial.value?.url || '').trim())
  const candidate = resolveMediaUrl(String(img.url || '').trim())
  return !!current && !!candidate && isSameMediaUrl(current, candidate)
}

const isShotAppliedMaterial = (img: ChatImage) => {
  const shotUrl = resolveMediaUrl(String(currentShot.value?.thumb || '').trim())
  const candidate = resolveMediaUrl(String(img.url || '').trim())
  return !!shotUrl && !!candidate && isSameMediaUrl(shotUrl, candidate)
}

const updateHistoryMaterialScrollState = () => {
  const el = historyMaterialListRef.value
  if (!el) {
    canScrollHistoryUp.value = false
    canScrollHistoryDown.value = false
    return
  }
  const maxTop = Math.max(0, el.scrollHeight - el.clientHeight)
  canScrollHistoryUp.value = el.scrollTop > 2
  canScrollHistoryDown.value = maxTop - el.scrollTop > 2
}

const scrollHistoryMaterials = (direction: 'up' | 'down') => {
  const el = historyMaterialListRef.value
  if (!el) return
  const offset = Math.max(96, Math.floor(el.clientHeight * 0.65))
  const nextTop = direction === 'up' ? el.scrollTop - offset : el.scrollTop + offset
  el.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' })
  window.setTimeout(() => {
    updateHistoryMaterialScrollState()
  }, 220)
}

const handleApplyMaterialToShot = async (img: ChatImage) => {
  const shot = currentShot.value
  if (!shot) return
  const materialUrl = resolveMediaUrl(String(img.url || '').trim())
  if (!materialUrl) return
  if (applyingMaterialId.value) return
  syncStoreIds()
  const { projectId, versionId } = getCurrentIds()
  if (!projectId || !versionId) {
    ElMessage.warning('缺少项目版本信息')
    return
  }
  applyingMaterialId.value = String(img.id || '').trim() || materialUrl
  try {
    const res = await axios.post(
      `/api/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}/storyboard/shots/${encodeURIComponent(String(shot.id))}/image-window/apply-material`,
      {
        material_url: materialUrl,
        material_type: img.type === 'video' ? 'video' : 'image'
      }
    )
    const appliedUrl = resolveMediaUrl(String(res?.data?.material_url || materialUrl).trim())
    const shotId = Number(shot.id)
    shots.value = shots.value.map(item => {
      if (item.id !== shotId) return item
      return {
        ...item,
        thumb: appliedUrl,
        mediaType: img.type === 'video' ? 'video' : 'image',
        status: 'done',
        error: ''
      }
    })
  } catch (error: any) {
    const message = String(error?.response?.data?.error || error?.message || '应用素材失败')
    ElMessage.error(message)
  } finally {
    applyingMaterialId.value = ''
  }
}

const handleHistoryMaterialClick = async (img: ChatImage) => {
  if (!img) return
  await handleApplyMaterialToShot(img)
}

const getCurrentShotMessages = () => {
  const shotId = Number(currentShot.value?.id || currentShotId.value)
  if (!Number.isFinite(shotId) || shotId <= 0) return [] as ChatMessage[]
  return chatHistoryByShot.value[shotId] || []
}

const setCurrentShotMessages = (messages: ChatMessage[]) => {
  const shotId = Number(currentShot.value?.id || currentShotId.value)
  if (!Number.isFinite(shotId) || shotId <= 0) return
  chatHistoryByShot.value = {
    ...chatHistoryByShot.value,
    [shotId]: messages
  }
}

const getTextareaElement = () => {
  return ((editInputRef.value as any)?.textarea || null) as HTMLTextAreaElement | null
}

const closeMentionDropdown = () => {
  mentionDropdownVisible.value = false
  mentionQuery.value = ''
  mentionRange.value = null
  mentionDropdownStyle.value = {}
}

const getTextAreaCaretLinePosition = (textarea: HTMLTextAreaElement, cursor: number) => {
  const div = document.createElement('div')
  const style = window.getComputedStyle(textarea)
  const props = [
    'boxSizing',
    'width',
    'height',
    'overflowX',
    'overflowY',
    'borderTopWidth',
    'borderRightWidth',
    'borderBottomWidth',
    'borderLeftWidth',
    'paddingTop',
    'paddingRight',
    'paddingBottom',
    'paddingLeft',
    'fontStyle',
    'fontVariant',
    'fontWeight',
    'fontStretch',
    'fontSize',
    'fontFamily',
    'lineHeight',
    'textAlign',
    'textTransform',
    'textIndent',
    'textDecoration',
    'letterSpacing',
    'wordSpacing',
    'tabSize'
  ] as const
  div.style.position = 'absolute'
  div.style.visibility = 'hidden'
  div.style.whiteSpace = 'pre-wrap'
  div.style.wordBreak = 'break-word'
  div.style.left = '-9999px'
  for (const key of props) {
    ;(div.style as any)[key] = style[key]
  }
  const text = String(textarea.value || '')
  div.textContent = text.slice(0, cursor)
  const span = document.createElement('span')
  span.textContent = text.slice(cursor) || '.'
  div.appendChild(span)
  document.body.appendChild(div)
  const top = span.offsetTop
  const left = span.offsetLeft
  const lineHeight = Number.parseFloat(style.lineHeight || '0') || 20
  document.body.removeChild(div)
  return { top, left, lineHeight }
}

const updateMentionDropdownPosition = () => {
  const textarea = getTextareaElement()
  if (!textarea || !mentionRange.value) return
  const container = textarea.closest('.input-container') as HTMLElement | null
  if (!container) return
  const cursor = mentionRange.value.end
  const caret = getTextAreaCaretLinePosition(textarea, cursor)
  const textareaRect = textarea.getBoundingClientRect()
  const containerRect = container.getBoundingClientRect()
  const leftRaw = textareaRect.left - containerRect.left + caret.left - textarea.scrollLeft
  const topRaw = textareaRect.top - containerRect.top + caret.top - textarea.scrollTop
  const maxLeft = Math.max(12, container.clientWidth - 260)
  const left = Math.min(Math.max(12, leftRaw), maxLeft)
  const top = Math.max(12, topRaw)
  mentionDropdownStyle.value = {
    left: `${left}px`,
    top: `${top}px`
  }
}

const handleEditPromptInput = () => {
  if (visualEditMode.value !== 'text-to-image') {
    closeMentionDropdown()
    return
  }
  const textarea = getTextareaElement()
  if (!textarea) {
    closeMentionDropdown()
    return
  }
  const cursor = Number.isFinite(textarea.selectionStart) ? Number(textarea.selectionStart) : String(editPrompt.value || '').length
  const source = String(editPrompt.value || '')
  const textBeforeCursor = source.slice(0, cursor)
  const match = textBeforeCursor.match(/(?:^|\s)@([^\s@]*)$/)
  if (!match) {
    closeMentionDropdown()
    return
  }
  const keyword = String(match[1] || '')
  mentionQuery.value = keyword
  mentionRange.value = { start: cursor - keyword.length - 1, end: cursor }
  mentionDropdownVisible.value = mentionFilteredCandidates.value.length > 0
  if (mentionDropdownVisible.value) {
    nextTick(() => {
      updateMentionDropdownPosition()
    })
  }
}

const handlePickMention = (item: MentionCandidate) => {
  const range = mentionRange.value
  if (!range) return
  const source = String(editPrompt.value || '')
  const nextPrompt = `${source.slice(0, range.start)}@${item.name} ${source.slice(range.end)}`
  const nextCursor = range.start + item.name.length + 2
  editPrompt.value = nextPrompt
  closeMentionDropdown()
  nextTick(() => {
    const textarea = getTextareaElement()
    if (!textarea) return
    textarea.focus()
    textarea.setSelectionRange(nextCursor, nextCursor)
  })
}

const parseTextToImageReferences = (rawPrompt: string) => {
  const refs: Array<{ name: string; url: string }> = []
  const seen = new Set<string>()
  const pattern = /@([^\s@，。！？,.!?;；:：]+)/g
  let matched: RegExpExecArray | null = null
  while ((matched = pattern.exec(rawPrompt)) !== null) {
    const name = String(matched[1] || '').trim()
    if (!name || seen.has(name)) continue
    const candidate = mentionCandidateMap.value.get(name)
    if (!candidate || !candidate.url) continue
    seen.add(name)
    refs.push({ name, url: resolveMediaUrl(candidate.url) })
  }
  return refs
}

const mapServerMessageToChatMessage = (item: any): ChatMessage | null => {
  const id = Number(item?.id || 0)
  const role = String(item?.role || '').trim()
  const messageType = String(item?.message_type || '').trim()
  const content = String(item?.content || '').trim()
  const createdAt = String(item?.created_at || '').trim()
  const payload = item?.payload && typeof item.payload === 'object' ? item.payload : {}
  if (role === 'user') {
    return {
      id: `msg-${id || Date.now()}`,
      role: 'user',
      content: content || String(payload?.prompt || ''),
      createdAt
    }
  }
  if (role !== 'ai') return null
  const mediaType = String(payload?.media_type || '').trim().toLowerCase()
  const imageUrl = String(payload?.image_url || '').trim()
  const videoUrl = String(payload?.video_url || '').trim()
  const mediaUrl = String(payload?.media_url || '').trim()
  const images: ChatImage[] = []
  if (mediaType === 'video') {
    const finalVideoUrl = videoUrl || mediaUrl
    if (finalVideoUrl) {
      images.push({ id: `img-${id || Date.now()}-0`, url: resolveMediaUrl(finalVideoUrl), type: 'video' })
    }
  } else if (mediaType === 'image') {
    const finalImageUrl = imageUrl || mediaUrl
    if (finalImageUrl) {
      images.push({ id: `img-${id || Date.now()}-0`, url: resolveMediaUrl(finalImageUrl), type: 'image' })
    }
  } else if (imageUrl || mediaUrl) {
    const finalImageUrl = imageUrl || mediaUrl
    images.push({ id: `img-${id || Date.now()}-0`, url: resolveMediaUrl(finalImageUrl), type: 'image' })
  }
  if (mediaType !== 'video' && videoUrl) {
    images.push({ id: `img-${id || Date.now()}-1`, url: resolveMediaUrl(videoUrl), type: 'video' })
  }
  return {
    id: `msg-${id || Date.now()}`,
    role: 'ai',
    type: messageType === 'status' ? 'status' : 'result',
    content: content || (messageType === 'status' ? '正在生成...' : ''),
    images: images.length > 0 ? images : undefined,
    createdAt
  }
}

const buildGenerateResultImages = (data: any): ChatImage[] => {
  const mediaType = String(data?.media_type || '').trim().toLowerCase()
  const imageUrl = String(data?.image_url || '').trim()
  const videoUrl = String(data?.video_url || '').trim()
  const mediaUrl = String(data?.media_url || '').trim()
  const images: ChatImage[] = []
  if (mediaType === 'video') {
    const finalVideoUrl = videoUrl || mediaUrl
    if (finalVideoUrl) {
      images.push({ id: `img-${Date.now()}-0`, url: resolveMediaUrl(finalVideoUrl), type: 'video' })
    }
    return images
  }
  if (imageUrl || mediaUrl) {
    const finalImageUrl = imageUrl || mediaUrl
    images.push({ id: `img-${Date.now()}-0`, url: resolveMediaUrl(finalImageUrl), type: 'image' })
  }
  if (mediaType !== 'image' && videoUrl) {
    images.push({ id: `img-${Date.now()}-1`, url: resolveMediaUrl(videoUrl), type: 'video' })
  }
  return images
}

const isChatNearBottom = () => {
  const el = chatMessageContainerRef.value
  if (!el) return true
  const gap = el.scrollHeight - el.clientHeight - el.scrollTop
  return gap <= 32
}

const scrollChatToBottom = (behavior: ScrollBehavior = 'auto') => {
  const el = chatMessageContainerRef.value
  if (!el) return
  el.scrollTo({ top: el.scrollHeight, behavior })
}

const handleChatScroll = () => {
  chatAutoScrollLock.value = isChatNearBottom()
}

const loadShotChatMessages = async (shotId: number) => {
  if (!Number.isFinite(shotId) || shotId <= 0) return
  syncStoreIds()
  const { projectId, versionId } = getCurrentIds()
  if (!projectId || !versionId) return
  const res = await axios.get(
    `/api/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}/storyboard/shots/${encodeURIComponent(String(shotId))}/image-window/messages`
  )
  const rows = Array.isArray(res?.data?.messages) ? res.data.messages : []
  const mapped = rows.map(mapServerMessageToChatMessage).filter(Boolean) as ChatMessage[]
  chatHistoryByShot.value = {
    ...chatHistoryByShot.value,
    [shotId]: mapped
  }
}

const handleSend = async () => {
  const prompt = String(editPrompt.value || '').trim()
  if (!prompt || chatRequesting.value) return
  if (!currentShot.value) return
  if (!['chat', 'text-to-image', 'video'].includes(visualEditMode.value)) {
    ElMessage.warning('当前模式暂不支持画面窗口生图')
    return
  }
  if (['chat', 'video'].includes(visualEditMode.value) && !currentSelectedMaterial.value?.url) {
    ElMessage.warning('请先选中参考素材')
    return
  }
  if (visualEditMode.value === 'video' && currentSelectedMaterial.value?.type === 'video') {
    ElMessage.warning('视频生成仅支持参考图片，请先选中图片素材')
    return
  }
  const refs = visualEditMode.value === 'text-to-image' ? parseTextToImageReferences(prompt) : []
  const baseMessages = getCurrentShotMessages()
  const now = Date.now()
  const optimisticMessages: ChatMessage[] = [
    ...baseMessages,
    { id: `local-user-${now}`, role: 'user', content: prompt, createdAt: new Date(now).toISOString() },
    {
      id: `local-ai-status-${now}`,
      role: 'ai',
      type: 'status',
      content: visualEditMode.value === 'video' ? '视频生成中...' : '正在生成...',
      createdAt: new Date(now).toISOString()
    }
  ]
  setCurrentShotMessages(optimisticMessages)
  editPrompt.value = ''
  closeMentionDropdown()
  syncStoreIds()
  const { projectId, versionId } = getCurrentIds()
  if (!projectId || !versionId) return
  chatRequesting.value = true
  try {
    const res = await axios.post(
      `/api/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}/storyboard/shots/${encodeURIComponent(String(currentShot.value.id))}/image-window/generate`,
      {
        mode: visualEditMode.value,
        prompt,
        width: storyboardSize.value.width,
        height: storyboardSize.value.height,
        aspect_ratio: visualEditMode.value === 'video' ? currentAspectRatio.value : '',
        frames: visualEditMode.value === 'video' ? videoFrames.value : undefined,
        reference_image_url: ['chat', 'video'].includes(visualEditMode.value)
          ? resolveMediaUrl(String(currentSelectedMaterial.value?.url || '').trim())
          : '',
        reference_image_urls: refs.map(item => item.url),
        reference_names: refs.map(item => item.name)
      },
      { timeout: 10 * 60 * 1000 }
    )
    const resultImages = buildGenerateResultImages(res?.data)
    const resultMessage: ChatMessage = {
      id: `local-ai-result-${Date.now()}`,
      role: 'ai',
      type: 'result',
      content: '生成完成',
      images: resultImages.length > 0 ? resultImages : undefined
    }
    setCurrentShotMessages([...getCurrentShotMessages(), resultMessage])
    if (visualEditMode.value === 'video') {
      const latestVideo = resultImages.find(item => item.type === 'video' && String(item.url || '').trim())
      if (latestVideo) {
        await handleApplyMaterialToShot(latestVideo)
      }
    }
    await loadShotChatMessages(currentShot.value.id).catch(() => {})
  } catch (error: any) {
    const msg = String(error?.response?.data?.error || error?.message || '生成失败').trim() || '生成失败'
    setCurrentShotMessages([
      ...getCurrentShotMessages(),
      { id: `local-ai-error-${Date.now()}`, role: 'ai', type: 'result', content: `生成失败：${msg}` }
    ])
    ElMessage.error(msg)
    await loadShotChatMessages(currentShot.value.id).catch(() => {})
  } finally {
    chatRequesting.value = false
  }
}

// Export Options
const watermarkEnabled = ref(true)

const buildExportRequestPayload = (exportType: ExportActionType): ExportRequestPayload | null => {
  const { projectId, versionId } = getCurrentIds()
  if (!projectId || !versionId) return null
  return {
    project_id: projectId,
    version_id: versionId,
    export_type: exportType,
    export_started_at: new Date().toISOString(),
    watermark_enabled: Boolean(watermarkEnabled.value)
  }
}

const exportActionLabelMap: Record<ExportActionType, string> = {
  full_video: '导出完整视频',
  all_shots: '导出全部分镜'
}

const resolveExportStatus = (rawStatus: unknown): ExportProgressStatus => {
  const status = String(rawStatus || '').trim().toLowerCase()
  if (['done', 'completed', 'success', 'succeeded', 'finished'].includes(status)) return 'completed'
  if (['failed', 'error', 'canceled', 'cancelled', 'timeout'].includes(status)) return 'failed'
  if (['queued', 'pending', 'submitted', 'submitting', 'created'].includes(status)) return 'submitting'
  if (status) return 'processing'
  return 'processing'
}

const normalizeExportPercent = (value: unknown) => {
  const raw = Number(value)
  if (!Number.isFinite(raw) || raw < 0) return 0
  if (raw <= 1) return Math.round(raw * 100)
  return Math.max(0, Math.min(100, Math.round(raw)))
}

const resolveExportDownloadUrl = (payload: any) => {
  const candidate = [
    payload?.download_url,
    payload?.downloadUrl,
    payload?.file_url,
    payload?.fileUrl,
    payload?.url,
    payload?.data?.download_url,
    payload?.data?.downloadUrl,
    payload?.data?.file_url,
    payload?.data?.fileUrl,
    payload?.data?.url
  ]
    .map(item => String(item || '').trim())
    .find(Boolean)
  if (!candidate) return ''
  if (/^(https?:\/\/|blob:|data:)/i.test(candidate)) return candidate
  if (candidate.startsWith('//')) return `${window.location.protocol}${candidate}`
  if (candidate.startsWith('/')) return `${window.location.origin}${candidate}`
  return `${window.location.origin}/${candidate}`
}

const resolveExportFileName = (payload: any, exportType: ExportActionType) => {
  const candidate = [
    payload?.file_name,
    payload?.fileName,
    payload?.filename,
    payload?.name,
    payload?.data?.file_name,
    payload?.data?.fileName,
    payload?.data?.filename,
    payload?.data?.name
  ]
    .map(item => String(item || '').trim())
    .find(Boolean)
  if (candidate) return candidate
  return `${projectTitle.value || '分镜编辑'}.${exportType === 'full_video' ? 'mp4' : 'zip'}`
}

const resolveExportEndpointCandidates = () => {
  return ['export', 'exports', 'download']
}

const clearExportPollingTimer = () => {
  if (exportPollingTimer.value !== null) {
    window.clearTimeout(exportPollingTimer.value)
    exportPollingTimer.value = null
  }
}

const resetExportProgressState = () => {
  clearExportPollingTimer()
  exportTaskId.value = ''
  exportRequesting.value = false
  exportPollingVersion.value += 1
}

const triggerExportDownload = (url: string, fileName: string) => {
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.target = '_blank'
  link.rel = 'noopener'
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
}

const handleExportDialogClosed = () => {
  if (exportInFlight.value) return
  resetExportProgressState()
  exportProgressStatus.value = 'idle'
  exportProgressMessage.value = '等待导出'
  exportProgressPercent.value = 0
  currentExportAction.value = ''
}

const applyExportProgressPayload = (payload: any, exportType: ExportActionType) => {
  const status = resolveExportStatus(payload?.status ?? payload?.state ?? payload?.phase)
  exportProgressStatus.value = status
  if (status === 'completed') {
    exportProgressPercent.value = 100
  } else if (status === 'submitting') {
    exportProgressPercent.value = Math.min(95, Math.max(5, normalizeExportPercent(payload?.progress ?? payload?.progress_percent)))
  } else if (status === 'processing') {
    exportProgressPercent.value = Math.min(99, Math.max(10, normalizeExportPercent(payload?.progress ?? payload?.progress_percent)))
  }
  const text = String(payload?.message || payload?.status_text || '').trim()
  if (text) {
    exportProgressMessage.value = text
  } else if (status === 'completed') {
    exportProgressMessage.value = '导出完成，正在发起下载'
  } else if (status === 'failed') {
    exportProgressMessage.value = '导出失败'
  } else {
    exportProgressMessage.value = '导出处理中，请稍候...'
  }
  if (status === 'completed') {
    const downloadUrl = resolveExportDownloadUrl(payload)
    if (!downloadUrl) {
      exportProgressStatus.value = 'failed'
      exportProgressMessage.value = '导出完成但未返回下载地址'
      ElMessage.error('导出完成但未返回下载地址')
      resetExportProgressState()
      return true
    }
    triggerExportDownload(downloadUrl, resolveExportFileName(payload, exportType))
    ElMessage.success(`${exportActionLabelMap[exportType]}已开始下载`)
    resetExportProgressState()
    window.setTimeout(() => {
      exportProgressVisible.value = false
    }, 800)
    return true
  }
  if (status === 'failed') {
    resetExportProgressState()
    const errText = String(payload?.error || payload?.message || '导出失败').trim() || '导出失败'
    exportProgressMessage.value = errText
    ElMessage.error(errText)
    return true
  }
  return false
}

const startExportProgressPolling = (
  projectId: string,
  versionId: string,
  taskId: string,
  exportType: ExportActionType,
  exportEndpointBase: string
) => {
  clearExportPollingTimer()
  const currentVersion = exportPollingVersion.value
  const poll = async () => {
    if (currentVersion !== exportPollingVersion.value) return
    try {
      const res = await axios.get(
        `/api/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}/storyboard/${encodeURIComponent(exportEndpointBase)}/tasks/${encodeURIComponent(taskId)}`
      )
      const data = res?.data || {}
      const finished = applyExportProgressPayload(data, exportType)
      if (finished) return
      if (currentVersion !== exportPollingVersion.value) return
      exportPollingTimer.value = window.setTimeout(poll, 1500)
    } catch (error: any) {
      if (currentVersion !== exportPollingVersion.value) return
      const msg = String(error?.response?.data?.error || error?.message || '导出状态查询失败').trim() || '导出状态查询失败'
      exportProgressStatus.value = 'failed'
      exportProgressMessage.value = msg
      resetExportProgressState()
      ElMessage.error(msg)
    }
  }
  exportPollingTimer.value = window.setTimeout(poll, 1000)
}

const handleExportAction = async (exportType: ExportActionType) => {
  const payload = buildExportRequestPayload(exportType)
  if (!payload) {
    ElMessage.warning('缺少项目版本信息，请返回策划页重试')
    return
  }
  if (exportInFlight.value) {
    ElMessage.warning('已有导出任务处理中，请稍候')
    return
  }
  exportMenuVisible.value = false
  currentExportAction.value = exportType
  exportProgressVisible.value = true
  exportRequesting.value = true
  exportProgressStatus.value = 'submitting'
  exportProgressPercent.value = 8
  exportProgressMessage.value = '正在提交导出任务...'
  exportPollingVersion.value += 1
  try {
    let data: any = {}
    let endpointBase = 'export'
    let submitError: any = null
    for (const candidate of resolveExportEndpointCandidates()) {
      try {
        const res = await axios.post(
          `/api/projects/${encodeURIComponent(payload.project_id)}/versions/${encodeURIComponent(payload.version_id)}/storyboard/${encodeURIComponent(candidate)}`,
          payload,
          { timeout: 60 * 1000 }
        )
        data = res?.data || {}
        endpointBase = candidate
        submitError = null
        break
      } catch (error: any) {
        submitError = error
        const status = Number(error?.response?.status || 0)
        if (status !== 404) {
          throw error
        }
      }
    }
    if (submitError) throw submitError
    const taskId = String(data?.task_id || data?.taskId || data?.data?.task_id || data?.data?.taskId || '').trim()
    if (taskId) {
      exportTaskId.value = taskId
      exportRequesting.value = false
      exportProgressStatus.value = 'processing'
      exportProgressPercent.value = Math.max(12, normalizeExportPercent(data?.progress ?? data?.progress_percent))
      exportProgressMessage.value = String(data?.message || '导出处理中，请稍候...').trim() || '导出处理中，请稍候...'
      startExportProgressPolling(payload.project_id, payload.version_id, taskId, exportType, endpointBase)
      return
    }
    exportRequesting.value = false
    const finished = applyExportProgressPayload(data, exportType)
    if (!finished) {
      exportProgressStatus.value = 'failed'
      exportProgressMessage.value = '导出任务未返回可识别状态'
      ElMessage.error('导出任务未返回可识别状态')
      resetExportProgressState()
    }
  } catch (error: any) {
    const msg = String(error?.response?.data?.error || error?.message || '导出任务提交失败').trim() || '导出任务提交失败'
    exportProgressStatus.value = 'failed'
    exportProgressPercent.value = 0
    exportProgressMessage.value = msg
    resetExportProgressState()
    ElMessage.error(msg)
  }
}

const handleExpandList = () => {
  isShotListExpanded.value = true
  selectedShotIds.value = [] // Reset selection when manually expanding
}

const handleBatchConvertFromTimeline = () => {
  isShotListExpanded.value = true
  selectedShotIds.value = shots.value.map(s => s.id) // Select all by default
}

const toggleSelectAll = () => {
  if (selectedShotIds.value.length === shots.value.length) {
    selectedShotIds.value = []
  } else {
    selectedShotIds.value = shots.value.map(s => s.id)
  }
}

const toggleShotSelection = (id: number) => {
  const index = selectedShotIds.value.indexOf(id)
  if (index > -1) {
    selectedShotIds.value.splice(index, 1)
  } else {
    selectedShotIds.value.push(id)
  }
}

const handleBatchConvertAction = () => {
  if (selectedShotIds.value.length === 0) {
    selectedShotIds.value = shots.value.map(s => s.id) // Auto select all if none selected
  }
  batchConvertVisible.value = true
}

const buildPlaceholderImg = (label: string, bg = '333') => {
  const t = encodeURIComponent(label || '分镜')
  return `https://placehold.co/160x284/${bg}/FFF?text=${t}`
}

const shotStatusText = (status: ShotStatus) => {
  if (status === 'done') return '已生成'
  if (status === 'generating') return '生成中'
  if (status === 'failed') return '生成失败'
  return '待生成'
}

const formatTimelineSeconds = (seconds: number) => {
  if (!Number.isFinite(seconds)) {
    return '00:00'
  }
  const total = Math.max(0, Math.floor(seconds))
  const minutes = String(Math.floor(total / 60)).padStart(2, '0')
  const remainSeconds = String(total % 60).padStart(2, '0')
  return `${minutes}:${remainSeconds}`
}

const shots = ref<EditorShot[]>([])
const shotVideoDurationById = ref<Record<number, number>>({})
const shotAudioDurationById = ref<Record<number, number>>({})
const shotVideoDurationUrlById = ref<Record<number, string>>({})
const shotAudioDurationUrlById = ref<Record<number, string>>({})
const mediaDurationCache = new Map<string, number>()
const mediaDurationPromiseCache = new Map<string, Promise<number>>()
const previewPlaybackPlaying = ref(false)
const previewPlaybackCurrentTime = ref(0)
const previewPlaybackAudioDuration = ref(0)
const previewPlaybackAudio = ref<HTMLAudioElement | null>(null)
const previewPlaybackAudioUrl = ref('')
const previewPlaybackAudioShotId = ref<number | null>(null)
const previewPlaybackRafId = ref<number | null>(null)
const previewPlaybackLoopStartMs = ref(0)
const previewPlaybackLoopStartTime = ref(0)
const previewPlaybackSkipResetOnce = ref(false)
const timelineTrackViewportRef = ref<HTMLElement | null>(null)
const timelineIndicatorDragging = ref(false)
const timelineIndicatorPointerId = ref<number | null>(null)
const timelineIndicatorDragLeft = ref<number | null>(null)
const TIMELINE_TRACK_PADDING_X = 24
const TIMELINE_TRACK_ITEM_WIDTH = 120
const TIMELINE_TRACK_ITEM_GAP = 12
const getShotAudioDuration = (shotId: number) => {
  const duration = Number(shotAudioDurationById.value[shotId] || 0)
  return Number.isFinite(duration) ? Math.max(0, duration) : 0
}
const getShotVideoDuration = (shotId: number) => {
  const duration = Number(shotVideoDurationById.value[shotId] || 0)
  return Number.isFinite(duration) ? Math.max(0, duration) : 0
}
const getShotEffectiveDuration = (shot: EditorShot | undefined) => {
  if (!shot) return 0
  if (shot.mediaType === 'video') {
    return getShotVideoDuration(shot.id)
  }
  const cachedAudioDuration = getShotAudioDuration(shot.id)
  const currentAudioDuration = (
    previewPlaybackAudioShotId.value === shot.id &&
    Number.isFinite(previewPlaybackAudioDuration.value)
  )
    ? Math.max(0, Number(previewPlaybackAudioDuration.value))
    : 0
  return Math.max(cachedAudioDuration, currentAudioDuration)
}
const shotTimelineRanges = computed(() => {
  let cursor = 0
  return shots.value.map(shot => {
    const duration = getShotEffectiveDuration(shot)
    const start = cursor
    const end = start + duration
    cursor = end
    return {
      shotId: shot.id,
      start,
      end,
      duration
    }
  })
})
const previewPlaybackTotalDuration = computed(() => {
  const list = shotTimelineRanges.value
  if (list.length < 1) return 0
  return Math.max(0, Number(list[list.length - 1]?.end || 0))
})
const previewPlaybackDuration = computed(() => {
  return getShotEffectiveDuration(currentShot.value)
})
const previewPlaybackAbsoluteTime = computed(() => {
  const range = shotTimelineRanges.value.find(item => item.shotId === currentShotId.value)
  const local = Math.max(0, Number(previewPlaybackCurrentTime.value || 0))
  if (!range) return local
  if (range.duration <= 0) return Math.max(0, range.start)
  return Math.max(range.start, Math.min(range.end, range.start + local))
})
const previewPlaybackIcon = computed(() => (previewPlaybackPlaying.value ? VideoPause : VideoPlay))
const previewPlaybackTimeText = computed(() => {
  const current = formatTimelineSeconds(previewPlaybackAbsoluteTime.value)
  const total = formatTimelineSeconds(previewPlaybackTotalDuration.value)
  return `${current}/${total}`
})
const trackIndicatorStyle = computed(() => {
  const dragLeft = timelineIndicatorDragLeft.value
  if (timelineIndicatorDragging.value && dragLeft !== null) {
    return {
      left: `${dragLeft}px`
    }
  }
  const shotCount = shots.value.length
  if (shotCount < 1) {
    return {
      left: `${TIMELINE_TRACK_PADDING_X + TIMELINE_TRACK_ITEM_WIDTH / 2}px`
    }
  }
  const ranges = shotTimelineRanges.value
  const activeRange = ranges.find(item => item.shotId === currentShotId.value) || ranges[0]
  if (!activeRange) {
    return {
      left: `${TIMELINE_TRACK_PADDING_X + TIMELINE_TRACK_ITEM_WIDTH / 2}px`
    }
  }
  const shotIndex = Math.max(0, shots.value.findIndex(item => item.id === activeRange.shotId))
  const shotStartX = TIMELINE_TRACK_PADDING_X + shotIndex * (TIMELINE_TRACK_ITEM_WIDTH + TIMELINE_TRACK_ITEM_GAP)
  if (activeRange.duration <= 0) {
    return {
      left: `${shotStartX + TIMELINE_TRACK_ITEM_WIDTH / 2}px`
    }
  }
  const absolute = previewPlaybackAbsoluteTime.value
  const ratio = Math.max(0, Math.min(1, (absolute - activeRange.start) / activeRange.duration))
  const left = shotStartX + ratio * TIMELINE_TRACK_ITEM_WIDTH
  return {
    left: `${left}px`
  }
})
const voiceCharacterOptions = computed(() => {
  const unique = Array.from(new Set(shots.value.map(item => String(item.voiceCharacter || '').trim()).filter(Boolean)))
  return unique.length > 0 ? unique : ['旁白']
})

const goBackToScript = () => {
  const pid = String(scriptPlanningStore.projectId || '').trim()
  if (pid) {
    router.push({ path: '/script', query: { projectId: pid } })
    return
  }
  router.push('/script')
}

const getCurrentIds = () => {
  const projectId = String(route.query.projectId || scriptPlanningStore.projectId || '').trim()
  const versionId = String(route.query.versionId || scriptPlanningStore.versionId || '').trim()
  return { projectId, versionId }
}

const clampScaleValue = (value: number, fallback = 1.0) => {
  if (!Number.isFinite(value)) return fallback
  return Math.max(0.5, Math.min(2, value))
}

const toTtsRatioValue = (scale: number) => {
  const normalized = clampScaleValue(scale, 1.0)
  return Math.round((normalized - 1) * 100)
}

const fromStoredRatioOrScale = (value: unknown, fallback = 1.0) => {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return fallback
  if (numeric >= 0.5 && numeric <= 2) return clampScaleValue(numeric, fallback)
  return clampScaleValue(numeric / 100 + 1, fallback)
}

const resolveMediaUrl = (rawUrl: string) => {
  const value = String(rawUrl || '').trim()
  if (!value) return ''
  if (/^https?:\/\//i.test(value)) return value
  if (value.startsWith('//')) return `${window.location.protocol}${value}`
  const apiBase = String(import.meta.env.VITE_API_BASE_URL || '').trim()
  let origin = window.location.origin
  if (apiBase) {
    try {
      origin = new URL(apiBase, window.location.origin).origin
    } catch {
      origin = window.location.origin
    }
  }
  if (value.startsWith('/')) return `${origin}${value}`
  return `${origin}/${value}`
}

const toComparableMediaKey = (rawUrl: string) => {
  const value = String(rawUrl || '').trim()
  if (!value) return ''
  try {
    const u = new URL(value, window.location.origin)
    return `${u.pathname}${u.search}`
  } catch {
    return value
  }
}

const isSameMediaUrl = (a: string, b: string) => {
  const left = String(a || '').trim()
  const right = String(b || '').trim()
  if (!left || !right) return false
  if (left === right) return true
  return toComparableMediaKey(left) === toComparableMediaKey(right)
}

const mapLanguageCodeToLabel = (code: string) => {
  const normalized = String(code || '').trim().toLowerCase()
  if (!normalized) return ''
  if (normalized === 'zh-cn') return '中文'
  if (normalized === 'zh-tw') return '中文(繁体)'
  if (normalized.startsWith('zh')) return '中文'
  if (normalized === 'en-us' || normalized === 'en-gb') return '英语'
  if (normalized.startsWith('en')) return '英语'
  if (normalized.startsWith('ja')) return '日语'
  if (normalized.startsWith('ko')) return '韩语'
  if (normalized.startsWith('yue')) return '粤语'
  return normalized
}

const mapTagToDisplay = (tag: string) => {
  const value = String(tag || '').trim()
  if (!value) return ''
  return mapLanguageCodeToLabel(value)
}

const extractLanguageLabel = (item: any) => {
  const fromCodes = Array.isArray(item?.languages) ? item.languages : []
  for (const code of fromCodes) {
    const label = mapLanguageCodeToLabel(String(code || ''))
    if (label) return label
  }
  return String(item?.language || '').trim()
}

const normalizeSubtitleTimeline = (raw: unknown) => {
  const list = Array.isArray(raw) ? raw : []
  const mapped = list
    .map((item: any) => {
      const startMsRaw = Number(item?.start_ms ?? item?.startMs ?? item?.start)
      const endMsRaw = Number(item?.end_ms ?? item?.endMs ?? item?.end)
      const text = String(item?.text ?? item?.sentence ?? item?.content ?? '').trim()
      const startMs = Number.isFinite(startMsRaw) ? Math.max(0, Math.round(startMsRaw)) : NaN
      const endMs = Number.isFinite(endMsRaw) ? Math.max(0, Math.round(endMsRaw)) : NaN
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs || !text) return null
      return { startMs, endMs, text } as SubtitleTimelineItem
    })
    .filter(Boolean) as SubtitleTimelineItem[]
  mapped.sort((a, b) => a.startMs - b.startMs)
  return mapped
}

const loadVoiceProfiles = async (force = false) => {
  if (voiceDialogLoading.value) return
  if (!force && voiceTimbreOptions.value.length > 0) return
  voiceDialogLoading.value = true
  voiceDialogLoadError.value = ''
  try {
    const res = await axios.get('/api/voices/speakers', { timeout: 10000 })
    const items = Array.isArray(res?.data?.items) ? res.data.items : []
    const nextOptions: SpeakerProfile[] = []
    const next: Record<string, SpeakerProfile> = {}
    for (const item of items) {
      const name = String(item?.name || '').trim()
      if (!name) continue
      const emotions = (() => {
        if (Array.isArray(item?.emotion_options)) {
          return item.emotion_options
            .map((x: any) => {
              const label = String(x?.label ?? x?.Label ?? '').trim()
              const value = String(x?.value ?? x?.Value ?? '').trim()
              return { label, value }
            })
            .filter((x: EmotionOption) => !!x.label && !!x.value)
        }
        if (Array.isArray(item?.emotions)) {
          return item.emotions
            .map((x: unknown) => {
              const v = String(x || '').trim()
              return { label: v, value: v }
            })
            .filter((x: EmotionOption) => !!x.label && !!x.value)
        }
        return [] as EmotionOption[]
      })()
      const rawCategories = Array.isArray(item?.categories)
        ? item.categories.map((x: unknown) => String(x || '').trim()).filter((x: string) => !!x)
        : []
      const rawTags = Array.isArray(item?.tags)
        ? item.tags.map((x: unknown) => String(x || '').trim()).filter((x: string) => !!x)
        : []
      const mapped: SpeakerProfile = {
        id: String(item?.voice_type || item?.name || nextOptions.length + 1),
        name,
        voiceType: String(item?.voice_type || '').trim(),
        avatar: String(item?.avatar || '').trim(),
        tags: rawTags.map((tag: string) => mapTagToDisplay(tag)).join('/'),
        description: String(item?.description || '').trim(),
        gender: String(item?.gender || '').trim(),
        age: String(item?.age || '').trim(),
        language: extractLanguageLabel(item),
        categories: rawCategories,
        emotions,
        trialUrl: String(item?.trial_url || item?.short_trial_url || '').trim()
      }
      next[name] = mapped
      nextOptions.push(mapped)
    }
    voiceTimbreOptions.value = nextOptions
    speakerProfileByName.value = next
  } catch (error: any) {
    voiceTimbreOptions.value = []
    speakerProfileByName.value = {}
    const msg = String(error?.response?.data?.details || error?.response?.data?.error || error?.message || '').trim()
    voiceDialogLoadError.value = msg || '音色列表加载失败'
  } finally {
    voiceDialogLoading.value = false
  }
}

const openVoiceTimbreDialog = () => {
  if (voiceTimbreOptions.value.length < 1) {
    ElMessage.warning('暂无可切换音色')
    return
  }
  const current = String(voiceTimbre.value || '').trim()
  const matched = voiceTimbreOptions.value.find(item => item.name === current)
  voiceTimbreDraftId.value = matched?.id || voiceTimbreOptions.value[0]?.id || ''
  voiceTimbreDialogVisible.value = true
}

const handleVoiceDialogSelect = (voiceId: string) => {
  voiceTimbreDraftId.value = String(voiceId || '').trim()
}

const confirmVoiceTimbreSelection = (voiceId: string) => {
  const selectedId = String(voiceId || voiceTimbreDraftId.value || '').trim()
  if (!selectedId) {
    ElMessage.warning('请先选择音色')
    return
  }
  const selected = voiceTimbreOptions.value.find(item => item.id === selectedId)
  if (!selected) {
    ElMessage.warning('未找到选中的音色')
    return
  }
  voiceTimbre.value = selected.name
  voiceTimbreDialogVisible.value = false
}

const handleVoiceDialogPreview = async (voice: { name: string }) => {
  await toggleTimbreSampleByName(String(voice?.name || '').trim())
}

const handleVoiceDialogClosed = () => {
  stopCurrentShotVoicePreview()
}

const syncStoreIds = () => {
  const { projectId, versionId } = getCurrentIds()
  if (projectId) scriptPlanningStore.projectId = projectId
  if (versionId) scriptPlanningStore.versionId = versionId
}

const buildMentionCandidatesFromVersion = (data: any) => {
  const planningDoc = data?.planningDoc || {}
  const plan = planningDoc?.策划文档 || {}
  const selectedState = data?.selectedState && typeof data.selectedState === 'object' ? data.selectedState : {}
  const selectedRoles = selectedState?.roles && typeof selectedState.roles === 'object' ? selectedState.roles : {}
  const selectedScenes = selectedState?.scenes && typeof selectedState.scenes === 'object' ? selectedState.scenes : {}
  const mediaRoles = data?.media?.roles && typeof data.media.roles === 'object' ? data.media.roles : {}
  const mediaScenes = data?.media?.scenes && typeof data.media.scenes === 'object' ? data.media.scenes : {}
  const resolveNameUrl = (scope: 'role' | 'scene', name: string) => {
    const selected = scope === 'role'
      ? (selectedRoles?.[name] || {})
      : (selectedScenes?.[name] || {})
    const selectedUrl = String(selected?.selected_resolved_url || selected?.selected_image_url || '').trim()
    if (selectedUrl) return resolveMediaUrl(selectedUrl)
    const mediaListRaw = scope === 'role' ? mediaRoles?.[name] : mediaScenes?.[name]
    const mediaList = Array.isArray(mediaListRaw) ? mediaListRaw : []
    const first = mediaList[0] || {}
    const fallback = String(first?.resolved_url || first?.image_url || first?.remote_url || '').trim()
    return fallback ? resolveMediaUrl(fallback) : ''
  }
  const nextCandidates: MentionCandidate[] = []
  const pushCandidate = (scope: 'role' | 'scene', nameRaw: unknown) => {
    const name = String(nameRaw || '').trim()
    if (!name) return
    if (nextCandidates.some(item => item.name === name)) return
    nextCandidates.push({ name, scope, url: resolveNameUrl(scope, name) })
  }
  const roleList = Array.isArray(plan?.角色列表) ? plan.角色列表 : []
  for (const role of roleList) pushCandidate('role', role?.角色名称)
  const sceneList = Array.isArray(plan?.场景列表) ? plan.场景列表 : []
  for (const scene of sceneList) pushCandidate('scene', scene?.场景名称)
  mentionCandidates.value = nextCandidates
}

const applyVersionData = (data: any) => {
  const planningDoc = data?.planningDoc || {}
  const plan = planningDoc?.策划文档 || {}
  const narrationVoice = String(plan?.旁白音色 || '').trim()
  const roleVoiceMap = new Map<string, string>()
  const roleList = Array.isArray(plan?.角色列表) ? plan.角色列表 : []
  for (const role of roleList) {
    const roleName = String(role?.角色名称 || '').trim()
    const roleVoice = String(role?.角色配音 || '').trim()
    if (!roleName || !roleVoice) continue
    if (!roleVoiceMap.has(roleName)) roleVoiceMap.set(roleName, roleVoice)
  }
  const selectedState = data?.selectedState && typeof data.selectedState === 'object' ? data.selectedState : {}
  const shotState = selectedState?.shots && typeof selectedState.shots === 'object' ? selectedState.shots : {}
  const initialMaterialSeedByShot: Record<number, string> = {}
  if (typeof planningDoc?.项目名称 === 'string' && planningDoc.项目名称.trim()) {
    scriptPlanningStore.projectName = planningDoc.项目名称.trim()
  }
  const shotList = Array.isArray(plan?.分镜列表) ? plan.分镜列表 : []
  const nextShots: EditorShot[] = shotList.map((item: any, index: number) => {
    const shot = (item || {}) as ScriptPlanningShot & Record<string, unknown>
    const key = String(index)
    const stateItem = shotState?.[key] && typeof shotState[key] === 'object' ? shotState[key] : {}
    const roleName = String(shot?.配音角色 || '旁白').trim() || '旁白'
    const mappedVoice = roleName === '旁白'
      ? narrationVoice
      : (roleVoiceMap.get(roleName) || narrationVoice)
    const resolvedUrl = String((stateItem as any)?.selected_resolved_url || (stateItem as any)?.selected_image_url || (shot as any)?.resolved_url || (shot as any)?.image_url || '').trim()
    const rawSpeed = Number((stateItem as any)?.selected_speed)
    const rawVolume = Number((stateItem as any)?.selected_volume)
    const speedScale = fromStoredRatioOrScale(rawSpeed, 1.0)
    const volumeScale = Number.isFinite(rawVolume) && Math.abs(rawVolume - 1.6) < 0.0001
      ? 1.0
      : fromStoredRatioOrScale(rawVolume, 1.0)
    const selectedTimeline = normalizeSubtitleTimeline((stateItem as any)?.selected_subtitle_timeline)
    const shotTimeline = normalizeSubtitleTimeline((shot as any)?.subtitle_timeline)
    return {
      id: index + 1,
      thumb: resolvedUrl || buildPlaceholderImg(`分镜${index + 1}`),
      mediaType: String((stateItem as any)?.selected_media_type || (shot as any)?.media_type || 'image').trim().toLowerCase() === 'video' ? 'video' : 'image',
      prompt: String((shot as any)?.prompt || (shot as any)?.画面提示词 || shot.画面描述 || '').trim(),
      videoPrompt: String((shot as any)?.图生视频提示词 || '').trim(),
      voiceText: String(shot?.台词内容 || '').trim(),
      voiceCharacter: roleName,
      voiceTimbre: String((stateItem as any)?.selected_voice_name || mappedVoice || '').trim() || '未配置音色',
      voiceEmotion: String((stateItem as any)?.selected_emotion || '').trim(),
      voiceSpeed: speedScale,
      voiceVolume: volumeScale,
      audioUrl: resolveMediaUrl(String((stateItem as any)?.selected_audio_url || (shot as any)?.audio_url || '').trim()),
      audioError: String((stateItem as any)?.selected_audio_error || (shot as any)?.audio_error || '').trim(),
      subtitleTimeline: selectedTimeline.length > 0 ? selectedTimeline : shotTimeline,
      duration: 0,
      status: resolvedUrl ? 'done' : 'pending'
    }
  })
  shots.value = nextShots
  for (const s of nextShots) {
    const stateItem = shotState?.[String(Number(s.id) - 1)] && typeof shotState[String(Number(s.id) - 1)] === 'object'
      ? shotState[String(Number(s.id) - 1)]
      : {}
    const initialResolvedUrl = String((stateItem as any)?.initial_resolved_url || (stateItem as any)?.initial_image_url || '').trim()
    initialMaterialSeedByShot[Number(s.id)] = initialResolvedUrl || ''
  }
  for (const s of nextShots) {
    ensureInitialMaterial(Number(s.id), initialMaterialSeedByShot[Number(s.id)] || String(s.thumb || ''))
  }
  buildMentionCandidatesFromVersion(data)
  if (!shots.value.some(s => s.id === currentShotId.value) && shots.value.length > 0) {
    currentShotId.value = shots.value[0]?.id ?? 1
  }
  selectedShotIds.value = selectedShotIds.value.filter(id => shots.value.some(s => s.id === id))
}

const loadEditorVersion = async () => {
  syncStoreIds()
  const { projectId, versionId } = getCurrentIds()
  if (!projectId || !versionId) return
  const res = await axios.get(`/api/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}`)
  applyVersionData(res?.data || {})
}

const fillGeneratingPlaceholder = () => {
  shots.value = shots.value.map(shot => {
    if (shot.status === 'done') return shot
    return {
      ...shot,
      status: 'generating',
      error: '',
      thumb: buildPlaceholderImg(`分镜${shot.id}\\n生成中`, '334155')
    }
  })
}

const applyGenerateResult = (shotImages: any[]) => {
  const map = new Map<number, any>()
  for (const item of shotImages) {
    const idx = Number(item?.shot_index)
    if (!Number.isFinite(idx) || idx < 0) continue
    map.set(idx + 1, item)
  }
  shots.value = shots.value.map(shot => {
    const result = map.get(shot.id)
    if (!result) return shot
    const status = String(result?.status || '').trim()
    if (status === 'done') {
      const url = String(result?.resolved_url || result?.image_url || '').trim()
      if (!url) {
        return { ...shot, status: 'failed', error: '缺少返回图片' }
      }
      return { ...shot, status: 'done', error: '', thumb: url }
    }
    if (status === 'failed') {
      const error = String(result?.error || '生成失败').trim()
      return {
        ...shot,
        status: 'failed',
        error,
        thumb: buildPlaceholderImg(`分镜${shot.id}\\n失败`, '7f1d1d')
      }
    }
    return shot
  })
  for (const s of shots.value) {
    if (s.status === 'done') {
      ensureInitialMaterial(Number(s.id), String(s.thumb || ''))
    }
  }
}

const hasGeneratedShots = computed(() => shots.value.some(shot => shot.status === 'done'))

const stopPreviewPlaybackFrame = () => {
  if (previewPlaybackRafId.value !== null) {
    cancelAnimationFrame(previewPlaybackRafId.value)
    previewPlaybackRafId.value = null
  }
}

const disposePreviewPlaybackAudio = () => {
  const audio = previewPlaybackAudio.value
  if (!audio) return
  audio.pause()
  audio.onloadedmetadata = null
  audio.onended = null
  audio.onerror = null
  audio.src = ''
  previewPlaybackAudio.value = null
  previewPlaybackAudioUrl.value = ''
  previewPlaybackAudioShotId.value = null
  previewPlaybackAudioDuration.value = 0
}

const pausePreviewPlayback = () => {
  stopPreviewPlaybackFrame()
  const shot = currentShot.value
  const video = previewVideoRef.value
  if (shot?.mediaType === 'video' && video && !video.paused) {
    video.pause()
  }
  if (shot?.mediaType === 'video' && video && Number.isFinite(video.currentTime)) {
    previewPlaybackCurrentTime.value = Math.max(0, Number(video.currentTime))
  }
  const audio = previewPlaybackAudio.value
  if (audio && !audio.paused) {
    audio.pause()
  }
  if (audio && Number.isFinite(audio.currentTime)) {
    previewPlaybackCurrentTime.value = Math.max(0, Number(audio.currentTime))
  } else if (shot?.mediaType === 'video' && video && Number.isFinite(video.currentTime)) {
    previewPlaybackCurrentTime.value = Math.max(0, Number(video.currentTime))
  }
  previewPlaybackPlaying.value = false
}

const cleanupTimelineIndicatorPointer = () => {
  if (!timelineIndicatorDragging.value && timelineIndicatorPointerId.value === null) return
  timelineIndicatorDragging.value = false
  timelineIndicatorPointerId.value = null
  timelineIndicatorDragLeft.value = null
  window.removeEventListener('pointermove', handleTrackIndicatorPointerMove)
  window.removeEventListener('pointerup', handleTrackIndicatorPointerUp)
  window.removeEventListener('pointercancel', handleTrackIndicatorPointerUp)
}

const applyTimelineSeekByClientX = (clientX: number, pause = true) => {
  const viewport = timelineTrackViewportRef.value
  if (!viewport) return
  const ranges = shotTimelineRanges.value
  if (ranges.length < 1) return
  const rect = viewport.getBoundingClientRect()
  const viewportRelativeX = clientX - rect.left
  const contentX = viewportRelativeX + viewport.scrollLeft
  const itemStride = TIMELINE_TRACK_ITEM_WIDTH + TIMELINE_TRACK_ITEM_GAP
  const minX = TIMELINE_TRACK_PADDING_X
  const maxX = TIMELINE_TRACK_PADDING_X + Math.max(0, shots.value.length - 1) * itemStride + TIMELINE_TRACK_ITEM_WIDTH
  const normalizedX = Math.max(minX, Math.min(maxX, contentX))
  timelineIndicatorDragLeft.value = normalizedX
  const projected = normalizedX - TIMELINE_TRACK_PADDING_X
  const rawIndex = projected / itemStride
  const shotIndex = Math.max(0, Math.min(shots.value.length - 1, Math.floor(rawIndex)))
  const slotStartX = TIMELINE_TRACK_PADDING_X + shotIndex * itemStride
  const offsetInSlot = normalizedX - slotStartX
  const localRatio = Math.max(0, Math.min(1, offsetInSlot / TIMELINE_TRACK_ITEM_WIDTH))
  const targetShot = shots.value[shotIndex]
  const targetRange = ranges[shotIndex]
  if (!targetShot || !targetRange) return
  const duration = getShotEffectiveDuration(targetShot)
  const nextLocalTime = duration > 0 ? localRatio * duration : 0
  if (pause) {
    pausePreviewPlayback()
  }
  previewPlaybackSkipResetOnce.value = true
  currentShotId.value = Number(targetShot.id)
  previewPlaybackCurrentTime.value = nextLocalTime
  previewPlaybackLoopStartTime.value = nextLocalTime
  previewPlaybackLoopStartMs.value = performance.now()
  const currentAudio = previewPlaybackAudio.value
  if (currentAudio && previewPlaybackAudioShotId.value === Number(targetShot.id)) {
    try {
      currentAudio.currentTime = nextLocalTime
    } catch {
    }
  }
  if (targetShot.mediaType === 'video') {
    nextTick(() => {
      const video = previewVideoRef.value
      if (!video) return
      try {
        video.currentTime = Math.max(0, nextLocalTime)
      } catch {
      }
    })
  }
}

const handleTrackIndicatorPointerMove = (event: PointerEvent) => {
  if (!timelineIndicatorDragging.value) return
  if (timelineIndicatorPointerId.value !== null && event.pointerId !== timelineIndicatorPointerId.value) return
  applyTimelineSeekByClientX(event.clientX, true)
}

const handleTrackIndicatorPointerUp = (event: PointerEvent) => {
  if (!timelineIndicatorDragging.value) return
  if (timelineIndicatorPointerId.value !== null && event.pointerId !== timelineIndicatorPointerId.value) return
  cleanupTimelineIndicatorPointer()
}

const handleTrackIndicatorPointerDown = (event: PointerEvent) => {
  if (shots.value.length < 1) return
  cleanupTimelineIndicatorPointer()
  timelineIndicatorDragging.value = true
  timelineIndicatorPointerId.value = event.pointerId
  pausePreviewPlayback()
  applyTimelineSeekByClientX(event.clientX, true)
  window.addEventListener('pointermove', handleTrackIndicatorPointerMove)
  window.addEventListener('pointerup', handleTrackIndicatorPointerUp)
  window.addEventListener('pointercancel', handleTrackIndicatorPointerUp)
}

const handleTimelineShotClick = (shotId: number) => {
  const target = shots.value.find(item => Number(item.id) === Number(shotId))
  if (!target) return
  pausePreviewPlayback()
  previewPlaybackSkipResetOnce.value = true
  currentShotId.value = Number(target.id)
  previewPlaybackCurrentTime.value = 0
  previewPlaybackLoopStartTime.value = 0
  previewPlaybackLoopStartMs.value = performance.now()
  const audio = previewPlaybackAudio.value
  if (audio && previewPlaybackAudioShotId.value === Number(target.id)) {
    try {
      audio.currentTime = 0
    } catch {
    }
  }
  if (target.mediaType === 'video') {
    nextTick(() => {
      const video = previewVideoRef.value
      if (!video) return
      try {
        video.currentTime = 0
      } catch {
      }
    })
  }
}

const resetPreviewPlayback = (nextShotId: number | null) => {
  pausePreviewPlayback()
  previewPlaybackCurrentTime.value = 0
  previewPlaybackLoopStartMs.value = 0
  previewPlaybackLoopStartTime.value = 0
  if (previewPlaybackAudioShotId.value !== nextShotId) {
    disposePreviewPlaybackAudio()
  } else if (previewPlaybackAudio.value) {
    try {
      previewPlaybackAudio.value.currentTime = 0
    } catch {
    }
  }
}

const ensurePreviewPlaybackAudio = () => {
  const shot = currentShot.value
  if (!shot) {
    disposePreviewPlaybackAudio()
    return null
  }
  const source = resolveMediaUrl(String(shot.audioUrl || '').trim())
  if (!source) {
    disposePreviewPlaybackAudio()
    return null
  }
  const canReuse = (
    previewPlaybackAudio.value &&
    previewPlaybackAudioShotId.value === shot.id &&
    previewPlaybackAudioUrl.value === source
  )
  if (canReuse) return previewPlaybackAudio.value
  disposePreviewPlaybackAudio()
  const audio = new Audio(source)
  audio.preload = 'auto'
  audio.onloadedmetadata = () => {
    if (Number.isFinite(audio.duration)) {
      const duration = Math.max(0, Number(audio.duration))
      previewPlaybackAudioDuration.value = duration
      shotAudioDurationById.value = {
        ...shotAudioDurationById.value,
        [shot.id]: duration
      }
      shotAudioDurationUrlById.value = {
        ...shotAudioDurationUrlById.value,
        [shot.id]: source
      }
    }
  }
  audio.onended = () => {
    if (!previewPlaybackPlaying.value) return
  }
  audio.onerror = () => {
    if (previewPlaybackPlaying.value) {
      pausePreviewPlayback()
    }
  }
  previewPlaybackAudio.value = audio
  previewPlaybackAudioUrl.value = source
  previewPlaybackAudioShotId.value = shot.id
  return audio
}

const runPreviewPlaybackFrame = () => {
  if (!previewPlaybackPlaying.value) return
  const ranges = shotTimelineRanges.value
  const activeIndex = ranges.findIndex(item => item.shotId === currentShotId.value)
  const activeRange = activeIndex >= 0 ? ranges[activeIndex] : null
  if (!activeRange) {
    pausePreviewPlayback()
    return
  }
  const shot = currentShot.value
  const video = previewVideoRef.value
  const audio = previewPlaybackAudio.value
  let nextTime = previewPlaybackLoopStartTime.value + (performance.now() - previewPlaybackLoopStartMs.value) / 1000
  if (audio && !audio.paused && Number.isFinite(audio.currentTime)) {
    nextTime = Math.max(0, Number(audio.currentTime))
  } else if (shot?.mediaType === 'video' && video && !video.paused && Number.isFinite(video.currentTime)) {
    nextTime = Math.max(0, Number(video.currentTime))
  }
  const duration = previewPlaybackDuration.value
  const reachShotEnd = duration <= 0 || nextTime >= duration
  if (reachShotEnd) {
    const isLastShot = activeIndex >= ranges.length - 1
    if (isLastShot) {
      previewPlaybackCurrentTime.value = Math.max(0, duration)
      pausePreviewPlayback()
      return
    }
    const nextRange = ranges[activeIndex + 1]
    if (!nextRange) {
      pausePreviewPlayback()
      return
    }
    previewPlaybackSkipResetOnce.value = true
    currentShotId.value = Number(nextRange.shotId)
    previewPlaybackCurrentTime.value = 0
    previewPlaybackLoopStartTime.value = 0
    previewPlaybackLoopStartMs.value = performance.now()
    disposePreviewPlaybackAudio()
    nextTick(() => {
      const nextShot = shots.value.find(item => Number(item.id) === Number(nextRange.shotId))
      if (!nextShot) {
        previewPlaybackPlaying.value = false
        return
      }
      const nextAudio = ensurePreviewPlaybackAudio()
      if (nextShot.mediaType === 'video') {
        const nextVideo = previewVideoRef.value
        if (!nextVideo) {
          previewPlaybackPlaying.value = false
          return
        }
        try {
          nextVideo.currentTime = 0
        } catch {
        }
        void nextVideo.play().catch(() => {
          previewPlaybackPlaying.value = false
        })
      }
      if (nextAudio) {
        try {
          nextAudio.currentTime = 0
        } catch {
        }
        void nextAudio.play().catch(() => {
          if (nextShot.mediaType !== 'video') {
            previewPlaybackPlaying.value = false
          }
        })
      }
      previewPlaybackRafId.value = requestAnimationFrame(runPreviewPlaybackFrame)
    })
    return
  }
  previewPlaybackCurrentTime.value = Math.max(0, nextTime)
  previewPlaybackRafId.value = requestAnimationFrame(runPreviewPlaybackFrame)
}

const playPreviewPlayback = async () => {
  if (previewPlaybackPlaying.value) return
  const shot = currentShot.value
  if (!shot) return
  const duration = previewPlaybackDuration.value
  if (duration > 0 && previewPlaybackCurrentTime.value >= duration) {
    previewPlaybackCurrentTime.value = 0
  }
  const isVideoShot = shot.mediaType === 'video'
  const video = previewVideoRef.value
  const audio = ensurePreviewPlaybackAudio()
  const startAt = Math.max(0, previewPlaybackCurrentTime.value)
  if (audio) {
    try {
      audio.currentTime = startAt
    } catch {
    }
  }
  previewPlaybackLoopStartTime.value = startAt
  previewPlaybackLoopStartMs.value = performance.now()
  previewPlaybackPlaying.value = true
  if (isVideoShot) {
    if (!video) {
      previewPlaybackPlaying.value = false
      return
    }
    try {
      video.currentTime = startAt
    } catch {
    }
    try {
      await video.play()
      if (Number.isFinite(video.currentTime)) {
        previewPlaybackCurrentTime.value = Math.max(0, Number(video.currentTime))
        previewPlaybackLoopStartTime.value = previewPlaybackCurrentTime.value
        previewPlaybackLoopStartMs.value = performance.now()
      }
    } catch {
      previewPlaybackPlaying.value = false
      return
    }
  } else if (audio) {
    try {
      await audio.play()
      if (Number.isFinite(audio.currentTime)) {
        previewPlaybackCurrentTime.value = Math.max(0, Number(audio.currentTime))
        previewPlaybackLoopStartTime.value = previewPlaybackCurrentTime.value
        previewPlaybackLoopStartMs.value = performance.now()
      }
    } catch {
      previewPlaybackPlaying.value = false
      return
    }
  }
  if (audio && isVideoShot) {
    try {
      audio.currentTime = startAt
    } catch {
    }
    try {
      await audio.play()
      if (Number.isFinite(audio.currentTime)) {
        previewPlaybackCurrentTime.value = Math.max(0, Number(audio.currentTime))
        previewPlaybackLoopStartTime.value = previewPlaybackCurrentTime.value
        previewPlaybackLoopStartMs.value = performance.now()
      }
    } catch {
    }
  }
  runPreviewPlaybackFrame()
}

const handleTogglePreviewPlayback = async () => {
  if (previewPlaybackPlaying.value) {
    pausePreviewPlayback()
    return
  }
  await playPreviewPlayback()
}

const loadMediaDuration = async (source: string, mediaType: 'audio' | 'video') => {
  const normalizedSource = String(source || '').trim()
  if (!normalizedSource) return 0
  const cacheKey = `${mediaType}:${normalizedSource}`
  if (mediaDurationCache.has(cacheKey)) {
    return Number(mediaDurationCache.get(cacheKey) || 0)
  }
  const ongoing = mediaDurationPromiseCache.get(cacheKey)
  if (ongoing) return ongoing
  const task = new Promise<number>((resolve) => {
    let done = false
    let cleanup = () => {}
    const finish = (val: number, cleanup?: () => void) => {
      if (done) return
      done = true
      const normalized = Number.isFinite(val) ? Math.max(0, val) : 0
      mediaDurationPromiseCache.delete(cacheKey)
      if (normalized > 0) {
        mediaDurationCache.set(cacheKey, normalized)
      } else {
        mediaDurationCache.delete(cacheKey)
      }
      cleanup?.()
      resolve(normalized)
    }
    const timeoutId = window.setTimeout(() => {
      finish(0, cleanup)
    }, 10000)
    const media: HTMLAudioElement | HTMLVideoElement = mediaType === 'video'
      ? document.createElement('video')
      : new Audio()
    try {
      ;(media as any).muted = true
      ;(media as any).playsInline = true
      ;(media as any).crossOrigin = 'anonymous'
    } catch {
    }
    cleanup = () => {
      window.clearTimeout(timeoutId)
      media.onloadedmetadata = null
      media.onerror = null
      try {
        media.src = ''
      } catch {
      }
    }
    media.preload = 'metadata'
    media.onloadedmetadata = () => {
      finish(Number(media.duration), cleanup)
    }
    media.onerror = () => {
      finish(0, cleanup)
    }
    media.src = normalizedSource
    try {
      media.load()
    } catch {
    }
  })
  mediaDurationPromiseCache.set(cacheKey, task)
  return task
}

const ensureShotDurationMetadata = async (shot: EditorShot) => {
  if (shot.mediaType === 'video') {
    const source = resolveMediaUrl(String(shot.thumb || '').trim())
    if (!source) return
    if (shotVideoDurationUrlById.value[shot.id] === source && Number(shotVideoDurationById.value[shot.id] || 0) > 0) return
    shotVideoDurationUrlById.value = {
      ...shotVideoDurationUrlById.value,
      [shot.id]: source
    }
    const duration = await loadMediaDuration(source, 'video')
    if (shotVideoDurationUrlById.value[shot.id] !== source) return
    if (duration <= 0) return
    shotVideoDurationById.value = {
      ...shotVideoDurationById.value,
      [shot.id]: duration
    }
    return
  }
  const source = resolveMediaUrl(String(shot.audioUrl || '').trim())
  if (!source) return
  if (shotAudioDurationUrlById.value[shot.id] === source && Number(shotAudioDurationById.value[shot.id] || 0) > 0) return
  shotAudioDurationUrlById.value = {
    ...shotAudioDurationUrlById.value,
    [shot.id]: source
  }
  const duration = await loadMediaDuration(source, 'audio')
  if (shotAudioDurationUrlById.value[shot.id] !== source) return
  if (duration <= 0) return
  shotAudioDurationById.value = {
    ...shotAudioDurationById.value,
    [shot.id]: duration
  }
}

const triggerStoryboardGenerate = async () => {
  if (storyboardRequesting.value) return
  if (shots.value.length < 1) {
    ElMessage.warning('未找到分镜数据')
    return
  }
  syncStoreIds()
  const { projectId, versionId } = getCurrentIds()
  if (!projectId || !versionId) {
    ElMessage.warning('缺少项目版本信息，请返回策划页重试')
    return
  }
  const ratio = String(route.query.ratio || '9:16').trim()
  const size = ratioToSize[ratio] ?? { width: 1440, height: 2560 }
  storyboardRequesting.value = true
  fillGeneratingPlaceholder()
  try {
    const res = await axios.post(
      `/api/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}/storyboard/generate`,
      { width: size.width, height: size.height },
      { timeout: 10 * 60 * 1000 }
    )
    const result = Array.isArray(res?.data?.shot_images) ? res.data.shot_images : []
    applyGenerateResult(result)
    const failed = result.filter((x: any) => String(x?.status || '') === 'failed').length
    if (failed > 0) {
      ElMessage.warning(`分镜生成完成，${failed}条失败`)
    } else {
      ElMessage.success('分镜生成完成')
    }
    await loadEditorVersion().catch(() => {})
  } catch (error: any) {
    const message = String(error?.response?.data?.error || error?.message || '分镜生成失败')
    ElMessage.error(message)
    shots.value = shots.value.map(shot => {
      if (shot.status !== 'generating') return shot
      return {
        ...shot,
        status: 'failed',
        error: message,
        thumb: buildPlaceholderImg(`分镜${shot.id}\\n失败`, '7f1d1d')
      }
    })
  } finally {
    storyboardRequesting.value = false
  }
}

const stopCurrentShotVoicePreview = () => {
  if (currentShotVoiceAudio.value) {
    currentShotVoiceAudio.value.pause()
    currentShotVoiceAudio.value.currentTime = 0
    currentShotVoiceAudio.value = null
  }
  currentPlayingShotId.value = null
  currentPlayingTimbreName.value = ''
}

const isCurrentShotVoicePlaying = computed(() => {
  return !!currentShot.value && currentPlayingShotId.value === currentShot.value.id
})
const currentShotVoicePreviewIcon = computed(() => {
  if (shotVoicePreviewRequesting.value) return Loading
  return isCurrentShotVoicePlaying.value ? VideoPause : VideoPlay
})
const currentShotVoicePreviewText = computed(() => {
  if (shotVoicePreviewRequesting.value) return '请求中'
  return isCurrentShotVoicePlaying.value ? '暂停' : '试听'
})

const isCurrentTimbreSamplePlaying = computed(() => {
  const name = String(voiceTimbre.value || '').trim()
  if (!name) return false
  return currentPlayingTimbreName.value === name
})
const isCurrentTimbreSampleRequesting = computed(() => {
  const name = String(voiceTimbre.value || '').trim()
  return !!name && timbreSampleRequestingName.value === name
})
const currentTimbreSampleIcon = computed(() => {
  if (isCurrentTimbreSampleRequesting.value) return Loading
  return isCurrentTimbreSamplePlaying.value ? VideoPause : VideoPlay
})

const getCurrentSpeakerProfile = () => {
  const timbreName = String(voiceTimbre.value || '').trim()
  if (!timbreName) return null
  return speakerProfileByName.value[timbreName] || null
}

const getNormalizedDraftEmotion = () => {
  const speaker = getCurrentSpeakerProfile()
  const emotionList = Array.isArray(speaker?.emotions) ? speaker.emotions : []
  const selectedEmotionValue = String(voiceEmotion.value || '').trim()
  if (!selectedEmotionValue) return ''
  if (emotionList.length < 1) return ''
  const byValue = emotionList.find(item => item.value === selectedEmotionValue)
  if (byValue) return byValue.value
  const byLabel = emotionList.find(item => item.label === selectedEmotionValue)
  return byLabel?.value || ''
}

const buildCurrentShotVoiceDraftKey = (shotId: number) => {
  const text = String(voiceText.value || '').trim()
  const roleName = String(voiceCharacter.value || '').trim() || '旁白'
  const timbreName = String(voiceTimbre.value || '').trim()
  const emotion = getNormalizedDraftEmotion()
  const speedScale = clampScaleValue(Number(voiceSpeed.value), 1.0)
  const volumeScale = clampScaleValue(Number(voiceVolume.value), 1.0)
  return JSON.stringify({
    shotId,
    text,
    roleName,
    timbreName,
    emotion,
    speedScale,
    volumeScale
  })
}

const resetCurrentShotPreviewDraft = () => {
  shotPreviewGeneratedShotId.value = null
  shotPreviewGeneratedDraftKey.value = ''
  shotPreviewGeneratedAudioUrl.value = ''
}

const hasVoiceDraftChanges = computed(() => {
  const shot = currentShot.value
  if (!shot) return false
  const currentText = String(voiceText.value || '').trim()
  const currentRole = String(voiceCharacter.value || '').trim() || '旁白'
  const timbreName = String(voiceTimbre.value || '').trim()
  const normalizedEmotion = getNormalizedDraftEmotion()
  const speedScale = clampScaleValue(Number(voiceSpeed.value), 1.0)
  const volumeScale = clampScaleValue(Number(voiceVolume.value), 1.0)
  const previousText = String(shot.voiceText || '').trim()
  const previousRole = String(shot.voiceCharacter || '旁白').trim() || '旁白'
  const previousTimbre = String(shot.voiceTimbre || '').trim()
  const previousEmotion = String(shot.voiceEmotion || '').trim()
  const previousSpeedScale = fromStoredRatioOrScale(shot.voiceSpeed, 1.0)
  const previousVolumeScale = fromStoredRatioOrScale(shot.voiceVolume, 1.0)
  return (
    currentText !== previousText ||
    currentRole !== previousRole ||
    timbreName !== previousTimbre ||
    normalizedEmotion !== previousEmotion ||
    Math.abs(speedScale - previousSpeedScale) > 0.0001 ||
    Math.abs(volumeScale - previousVolumeScale) > 0.0001
  )
})

const playShotAudio = async (audioUrl: string, shotId: number) => {
  const playableUrl = String(audioUrl || '').trim()
  if (!playableUrl) return
  stopCurrentShotVoicePreview()
  const audio = new Audio(playableUrl)
  currentShotVoiceAudio.value = audio
  currentPlayingShotId.value = shotId
  currentPlayingTimbreName.value = ''
  audio.onloadedmetadata = () => {
    const seconds = Math.max(0, Math.floor(audio.duration || 0))
    voiceDuration.value = `${seconds}s`
  }
  audio.onended = () => {
    if (currentPlayingShotId.value === shotId) stopCurrentShotVoicePreview()
  }
  audio.onerror = () => {
    if (currentPlayingShotId.value === shotId) stopCurrentShotVoicePreview()
    ElMessage.error('音频试听失败，请稍后重试')
  }
  try {
    await audio.play()
  } catch {
    stopCurrentShotVoicePreview()
    ElMessage.error('当前浏览器阻止自动播放，请手动重试')
  }
}

const playTimbreSampleAudio = async (audioUrl: string, timbreName: string) => {
  const playableUrl = String(audioUrl || '').trim()
  if (!playableUrl) return
  stopCurrentShotVoicePreview()
  const audio = new Audio(playableUrl)
  currentShotVoiceAudio.value = audio
  currentPlayingShotId.value = null
  currentPlayingTimbreName.value = timbreName
  audio.onended = () => {
    if (currentPlayingTimbreName.value === timbreName) stopCurrentShotVoicePreview()
  }
  audio.onerror = () => {
    if (currentPlayingTimbreName.value === timbreName) stopCurrentShotVoicePreview()
    ElMessage.error('音色试听失败，请稍后重试')
  }
  try {
    await audio.play()
  } catch {
    stopCurrentShotVoicePreview()
    ElMessage.error('当前浏览器阻止自动播放，请手动重试')
  }
}

const toggleCurrentTimbreSamplePreview = async () => {
  if (timbreSampleRequestingName.value) return
  await toggleTimbreSampleByName(String(voiceTimbre.value || '').trim())
}

const handleToggleCurrentTimbreSamplePreview = async () => {
  if (timbreSampleRequestingName.value) return
  await toggleCurrentTimbreSamplePreview()
}

const toggleTimbreSampleByName = async (timbreNameInput: string) => {
  if (timbreSampleRequestingName.value) return
  const timbreName = String(timbreNameInput || '').trim()
  if (!timbreName) {
    ElMessage.warning('请先选择音色')
    return
  }
  if (currentPlayingTimbreName.value === timbreName) {
    stopCurrentShotVoicePreview()
    return
  }
  const profile = speakerProfileByName.value[timbreName]
  const trialRaw = String(profile?.trialUrl || '').trim()
  const trialUrl = resolveMediaUrl(trialRaw)
  if (!trialUrl) {
    ElMessage.warning('当前音色暂无官方试听音频')
    return
  }
  timbreSampleRequestingName.value = timbreName
  try {
    await playTimbreSampleAudio(trialUrl, timbreName)
  } finally {
    if (timbreSampleRequestingName.value === timbreName) timbreSampleRequestingName.value = ''
  }
}

const toggleCurrentShotVoicePreview = async () => {
  if (shotVoicePreviewRequesting.value || voiceConfirmRequesting.value) return
  const shot = currentShot.value
  if (!shot) return

  if (currentPlayingShotId.value === shot.id) {
    stopCurrentShotVoicePreview()
    return
  }

  const draftKey = buildCurrentShotVoiceDraftKey(shot.id)
  const hasCachedPreviewAudio = (
    shotPreviewGeneratedShotId.value === shot.id &&
    shotPreviewGeneratedDraftKey.value === draftKey &&
    !!String(shotPreviewGeneratedAudioUrl.value || '').trim()
  )
  if (hasCachedPreviewAudio) {
    await playShotAudio(String(shotPreviewGeneratedAudioUrl.value || '').trim(), shot.id)
    return
  }

  const shouldRegeneratePreview = hasVoiceDraftChanges.value || !String(shot.audioUrl || '').trim()
  if (shouldRegeneratePreview) {
    const payload = buildVoiceSubmitPayload()
    if (!payload.readableText) {
      ElMessage.warning('台词为空，无法试听')
      return
    }
    const roleName = String(voiceCharacter.value || '').trim() || '旁白'
    const timbreName = String(voiceTimbre.value || '').trim()
    if (!timbreName) {
      ElMessage.warning('请先选择音色')
      return
    }
    const speaker = getCurrentSpeakerProfile()
    const voiceType = String(speaker?.voiceType || '').trim()
    if (!voiceType) {
      ElMessage.warning('未找到对应音色配置')
      return
    }
    const speed = toTtsRatioValue(clampScaleValue(Number(voiceSpeed.value), 1.0))
    const volume = toTtsRatioValue(clampScaleValue(Number(voiceVolume.value), 1.0))
    const emotion = getNormalizedDraftEmotion()
    const { projectId, versionId } = getCurrentIds()
    if (!projectId || !versionId) {
      ElMessage.warning('缺少项目版本信息')
      return
    }
    shotVoicePreviewRequesting.value = true
    try {
      const res = await axios.post(
        `/api/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}/storyboard/shots/${encodeURIComponent(String(shot.id))}/preview-audio`,
        {
          text: payload.storageText,
          tts_text: payload.ttsText,
          text_type: payload.textType,
          role_name: roleName,
          voice_type: voiceType,
          speed,
          volume,
          ...(emotion ? { emotion } : {})
        },
        { timeout: 60 * 1000 }
      )
      const rawUrl = String(res?.data?.audio_url || '').trim()
      const audioUrl = resolveMediaUrl(rawUrl)
      if (!audioUrl) {
        ElMessage.warning('试听生成成功，但未返回可播放音频')
        return
      }
      shotPreviewGeneratedShotId.value = shot.id
      shotPreviewGeneratedDraftKey.value = draftKey
      shotPreviewGeneratedAudioUrl.value = audioUrl
      await playShotAudio(audioUrl, shot.id)
    } catch (error: any) {
      const message = String(error?.response?.data?.error || error?.message || '试听重生成失败')
      ElMessage.error(message)
    } finally {
      shotVoicePreviewRequesting.value = false
    }
    return
  }

  const audioUrl = String(shot.audioUrl || '').trim()
  if (!audioUrl) {
    const reason = String(shot.audioError || '').trim()
    if (reason) ElMessage.warning(`当前分镜配音不可试听：${reason}`)
    else ElMessage.warning('当前分镜暂无可试听音频')
    return
  }
  await playShotAudio(audioUrl, shot.id)
}

const handleConfirmVoiceChanges = async () => {
  if (voiceConfirmRequesting.value) return
  const shot = currentShot.value
  if (!shot) return
  const { projectId, versionId } = getCurrentIds()
  if (!projectId || !versionId) {
    ElMessage.warning('缺少项目版本信息')
    return
  }
  const payload = buildVoiceSubmitPayload()
  if (!payload.readableText) {
    ElMessage.warning('台词为空，无法确认修改')
    return
  }
  const roleName = String(voiceCharacter.value || '').trim() || '旁白'
  const timbreName = String(voiceTimbre.value || '').trim()
  if (!timbreName) {
    ElMessage.warning('请先选择音色')
    return
  }
  const speaker = getCurrentSpeakerProfile()
  const voiceType = String(speaker?.voiceType || '').trim()
  if (!voiceType) {
    ElMessage.warning('未找到对应音色配置')
    return
  }
  const speedScale = clampScaleValue(Number(voiceSpeed.value), 1.0)
  const volumeScale = clampScaleValue(Number(voiceVolume.value), 1.0)
  const speed = toTtsRatioValue(speedScale)
  const volume = toTtsRatioValue(volumeScale)
  const emotion = getNormalizedDraftEmotion()
  const draftKey = buildCurrentShotVoiceDraftKey(shot.id)
  const currentAudioUrl = (
    shotPreviewGeneratedShotId.value === shot.id &&
    shotPreviewGeneratedDraftKey.value === draftKey
  )
    ? String(shotPreviewGeneratedAudioUrl.value || '').trim()
    : ''
  voiceConfirmRequesting.value = true
  try {
    const res = await axios.post(
      `/api/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}/storyboard/shots/${encodeURIComponent(String(shot.id))}/apply-audio`,
      {
        text: payload.storageText,
        tts_text: payload.ttsText,
        text_type: payload.textType,
        role_name: roleName,
        voice_type: voiceType,
        speed,
        volume,
        apply_to_role: {
          timbre: voiceApplyTimbre.value,
          volume: voiceApplyVolume.value,
          speed: voiceApplySpeed.value
        },
        ...(currentAudioUrl ? { current_audio_url: currentAudioUrl } : {}),
        ...(emotion ? { emotion } : {})
      },
      { timeout: 2 * 60 * 1000 }
    )
    const doneCount = Number(res?.data?.affected_done || 0)
    const failedCount = Number(res?.data?.affected_failed || 0)
    await loadEditorVersion().catch(() => {})
    if (failedCount > 0) {
      ElMessage.warning(`确认修改完成：成功 ${doneCount} 条，失败 ${failedCount} 条`)
    } else {
      ElMessage.success(`确认修改完成：已更新 ${doneCount} 条配音`)
    }
    voiceApplyTimbre.value = false
    voiceApplyVolume.value = false
    voiceApplySpeed.value = false
    resetCurrentShotPreviewDraft()
  } catch (error: any) {
    const message = String(error?.response?.data?.error || error?.message || '确认修改失败')
    ElMessage.error(message)
  } finally {
    voiceConfirmRequesting.value = false
  }
}

const handleToggleCurrentShotVoicePreview = async () => {
  if (shotVoicePreviewRequesting.value || voiceConfirmRequesting.value) return
  await toggleCurrentShotVoicePreview()
}

const currentShot = computed(() => shots.value.find(s => s.id === currentShotId.value) || shots.value[0])
const getCurrentShotVideoPrompt = () => {
  const shot = currentShot.value
  if (!shot) return ''
  return String(shot.videoPrompt || '').trim()
}
const subtitlePreviewText = computed(() => {
  const fallback = String(visibleVoiceText.value || '').trim()
  const shot = currentShot.value
  const timeline = Array.isArray(shot?.subtitleTimeline) ? shot.subtitleTimeline : []
  if (timeline.length < 1) return fallback
  const localSeconds = Math.max(0, Number(previewPlaybackCurrentTime.value || 0))
  const currentMs = Math.floor(localSeconds * 1000)
  const hit = timeline.find(item => currentMs >= item.startMs && currentMs < item.endMs)
  if (hit?.text) return hit.text
  const first = timeline[0]
  const last = timeline[timeline.length - 1]
  if (first && currentMs < first.startMs) return first.text
  if (last && currentMs >= last.endMs) return last.text
  return ''
})
const subtitlePreviewStyle = computed(() => {
  const width = Math.max(0, subtitleMaxWidth.value)
  const bottom = Math.max(0, subtitleBottomOffset.value)
  if (width <= 0) {
    return {
      width: '80%',
      maxWidth: '80%',
      bottom: `${bottom}px`
    }
  }
  return {
    width: `${width}px`,
    maxWidth: `${width}px`,
    bottom: `${bottom}px`
  }
})

const updateSubtitleMaxWidth = () => {
  const wrapperWidth = Number(canvasWrapperRef.value?.clientWidth || 0)
  const wrapperHeight = Number(canvasWrapperRef.value?.clientHeight || 0)
  if (wrapperWidth <= 0 || wrapperHeight <= 0) {
    subtitleMaxWidth.value = 0
    subtitleBottomOffset.value = 30
    return
  }
  const sourceWidth = Number(storyboardSize.value?.width || 0)
  const sourceHeight = Number(storyboardSize.value?.height || 0)
  const sourceRatio = sourceWidth > 0 && sourceHeight > 0 ? sourceWidth / sourceHeight : 9 / 16
  const wrapperRatio = wrapperWidth / wrapperHeight
  const mediaWidth = wrapperRatio > sourceRatio ? wrapperHeight * sourceRatio : wrapperWidth
  const mediaHeight = wrapperRatio > sourceRatio ? wrapperHeight : wrapperWidth / sourceRatio
  const verticalPadding = Math.max(0, (wrapperHeight - mediaHeight) / 2)
  subtitleMaxWidth.value = mediaWidth * 0.8
  subtitleBottomOffset.value = verticalPadding + 30
}

watch(currentShot, (shot, previous) => {
  if ((previous?.id ?? null) !== (shot?.id ?? null)) {
    if (previewPlaybackSkipResetOnce.value) {
      previewPlaybackSkipResetOnce.value = false
    } else {
      resetPreviewPlayback(shot?.id ?? null)
    }
  }
  if (!shot) {
    currentSelectedMaterial.value = null
    closeMentionDropdown()
    return
  }
  const url = String(shot?.thumb || '').trim()
  if (!url) {
    currentSelectedMaterial.value = null
    return
  }
  const remembered = selectedReferenceByShot.value[Number(shot.id)]
  if (remembered?.url) {
    currentSelectedMaterial.value = {
      ...remembered,
      url: resolveMediaUrl(String(remembered.url || '').trim())
    }
  } else {
    const initial = initialMaterialByShot.value[Number(shot.id)]
    const fallbackUrl = String(initial?.url || url).trim()
    const fallbackSelected = {
      id: `selected-shot-${shot.id}`,
      url: resolveMediaUrl(fallbackUrl),
      type: (initial?.type === 'video' || shot.mediaType === 'video') ? 'video' as const : 'image' as const
    }
    currentSelectedMaterial.value = fallbackSelected
  }
  chatAutoScrollLock.value = true
  void setVoiceTextForEditor(String(shot.voiceText || ''))
  voiceCharacter.value = String(shot.voiceCharacter || '旁白').trim() || '旁白'
  voiceTimbre.value = String(shot.voiceTimbre || '').trim() || '未配置音色'
  voiceEmotion.value = String(shot.voiceEmotion || '').trim()
  voiceSpeed.value = fromStoredRatioOrScale(shot.voiceSpeed, 1.0)
  voiceVolume.value = fromStoredRatioOrScale(shot.voiceVolume, 1.0)
  voiceApplyTimbre.value = false
  voiceApplyVolume.value = false
  voiceApplySpeed.value = false
  voiceDuration.value = '--'
  resetCurrentShotPreviewDraft()
  stopCurrentShotVoicePreview()
  if (visualEditMode.value === 'video') {
    editPrompt.value = getCurrentShotVideoPrompt()
  }
  void loadShotChatMessages(shot.id).catch(() => {})
}, { immediate: true })

watch(
  () => [currentShotId.value, previewPlaybackCurrentTime.value, currentShot.value?.thumb || '', currentShot.value?.mediaType || ''],
  async () => {
    const shot = currentShot.value
    if (!shot || shot.mediaType !== 'video' || previewPlaybackPlaying.value) return
    await nextTick()
    const video = previewVideoRef.value
    if (!video) return
    const target = Math.max(0, Number(previewPlaybackCurrentTime.value || 0))
    if (Math.abs(Number(video.currentTime || 0) - target) < 0.04) return
    try {
      video.currentTime = target
    } catch {
    }
  }
)

watch(
  () => [currentShotId.value, chatMessages.value.length],
  async () => {
    await nextTick()
    if (chatAutoScrollLock.value) {
      scrollChatToBottom('auto')
    }
    updateHistoryMaterialScrollState()
  },
  { immediate: true }
)

const timelineDurationPrefetchNonce = ref(0)
const prefetchTimelineDurations = async (list: EditorShot[]) => {
  const nonce = timelineDurationPrefetchNonce.value + 1
  timelineDurationPrefetchNonce.value = nonce
  for (const shot of list) {
    if (timelineDurationPrefetchNonce.value !== nonce) return
    await ensureShotDurationMetadata(shot)
    await new Promise<void>(resolve => window.setTimeout(resolve, 0))
  }
}

watch(shots, (list) => {
  const validIds = new Set(list.map(item => Number(item.id)))
  const nextVideoDuration: Record<number, number> = {}
  const nextAudioDuration: Record<number, number> = {}
  const nextVideoSource: Record<number, string> = {}
  const nextAudioSource: Record<number, string> = {}
  for (const item of list) {
    const shotId = Number(item.id)
    if (!Number.isFinite(shotId) || shotId <= 0) continue
    if (shotVideoDurationById.value[shotId] !== undefined) {
      nextVideoDuration[shotId] = shotVideoDurationById.value[shotId]
    }
    if (shotAudioDurationById.value[shotId] !== undefined) {
      nextAudioDuration[shotId] = shotAudioDurationById.value[shotId]
    }
    if (shotVideoDurationUrlById.value[shotId]) {
      nextVideoSource[shotId] = shotVideoDurationUrlById.value[shotId]
    }
    if (shotAudioDurationUrlById.value[shotId]) {
      nextAudioSource[shotId] = shotAudioDurationUrlById.value[shotId]
    }
  }
  for (const key of Object.keys(shotVideoDurationById.value)) {
    const shotId = Number(key)
    if (!validIds.has(shotId)) {
      delete nextVideoDuration[shotId]
      delete nextVideoSource[shotId]
    }
  }
  for (const key of Object.keys(shotAudioDurationById.value)) {
    const shotId = Number(key)
    if (!validIds.has(shotId)) {
      delete nextAudioDuration[shotId]
      delete nextAudioSource[shotId]
    }
  }
  shotVideoDurationById.value = nextVideoDuration
  shotAudioDurationById.value = nextAudioDuration
  shotVideoDurationUrlById.value = nextVideoSource
  shotAudioDurationUrlById.value = nextAudioSource
  void prefetchTimelineDurations(list)
}, { immediate: true })

watch(currentTab, async (tab) => {
  if (tab !== 'voice') return
  await nextTick()
  renderVoiceSegmentsToEditor()
})

watch(voiceTimbre, (value) => {
  const key = String(value || '').trim()
  const profile = speakerProfileByName.value[key]
  const emotions = Array.isArray(profile?.emotions) ? profile.emotions : []
  const current = String(voiceEmotion.value || '').trim()
  if (emotions.length < 1) {
    voiceEmotion.value = ''
    return
  }
  const labelMatched = emotions.find(item => item.label === current)
  if (labelMatched) {
    voiceEmotion.value = labelMatched.value
    return
  }
  if (!current || !emotions.some(item => item.value === current)) {
    voiceEmotion.value = emotions[0]?.value || ''
  }
})

watch(storyboardSize, () => {
  updateSubtitleMaxWidth()
})

// Auto-fill input for lip-sync
watch(visualEditMode, (newVal) => {
  videoSettingPopoverVisible.value = false
  if (newVal === 'lip-sync') {
    editPrompt.value = '人物在说话'
  } else if (newVal === 'video') {
    editPrompt.value = getCurrentShotVideoPrompt()
  } else {
    editPrompt.value = ''
  }
  closeMentionDropdown()
})

onMounted(async () => {
  document.addEventListener('mousedown', handleGlobalMouseDown)
  syncStoreIds()
  await loadVoiceProfiles().catch(() => {})
  await loadEditorVersion().catch(() => {})
  const autoGenerate = String(route.query.autoGenerate || '').trim() === '1'
  if (autoGenerate && !hasGeneratedShots.value) {
    await triggerStoryboardGenerate()
  }
  await nextTick()
  scrollChatToBottom('auto')
  updateHistoryMaterialScrollState()
  updateSubtitleMaxWidth()
  if (canvasWrapperRef.value && typeof ResizeObserver !== 'undefined') {
    subtitleResizeObserver = new ResizeObserver(() => {
      updateSubtitleMaxWidth()
    })
    subtitleResizeObserver.observe(canvasWrapperRef.value)
  }
})

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', handleGlobalMouseDown)
  resetExportProgressState()
  cleanupTimelineIndicatorPointer()
  closePausePopover()
  stopCurrentShotVoicePreview()
  pausePreviewPlayback()
  disposePreviewPlaybackAudio()
  subtitleResizeObserver?.disconnect()
  subtitleResizeObserver = null
})

</script>

<style scoped lang="scss">
.editor-container {
  height: 100vh;
  width: 100%;
  background-color: #09090b;
  color: #fff;
  overflow: hidden;
  box-sizing: border-box;

  * {
    box-sizing: border-box;
  }
}

.editor-body {
    display: flex;
    height: 100%;
    width: 100%;
    overflow: hidden; /* Force clipping */
  }

  /* Left Sidebar (30%) */
.editor-sidebar {
  width: 30%;
  min-width: 320px;
  background-color: #18181b;
  border-right: 1px solid rgba(255, 255, 255, 0.08);
  display: flex;
  flex-direction: column;
  overflow: hidden; /* Prevent global scroll */
  flex-shrink: 0; /* Prevent sidebar from shrinking below min-width */
  
  .sidebar-header {
    height: 56px;
    display: flex;
    align-items: center;
    padding: 0 16px;
    background-color: #18181b;
    border-bottom: 1px solid rgba(255, 255, 255, 0.05);
    
    .logo-area {
      width: 32px;
      height: 32px;
      margin-right: 12px;
      .app-logo { width: 100%; height: 100%; }
    }

    .back-btn {
      display: flex;
      align-items: center;
      gap: 4px;
      font-size: 13px;
      color: #94a3b8;
      cursor: pointer;
      padding: 4px 8px;
      border-radius: 4px;
      &:hover { background: rgba(255,255,255,0.05); color: #fff; }
    }
    
    .project-title {
      margin-left: 12px;
      font-size: 14px;
      font-weight: 500;
      color: #e2e8f0;
    }
  }

  .shot-label-row {
    padding: 12px 20px;
    
    .shot-tag {
      font-size: 13px;
      color: #94a3b8;
    }
  }

  .function-panel {
    flex: 1;
    display: flex;
    overflow: hidden;
    
    .sidebar-tabs {
      width: 64px;
      background-color: #18181b;
      display: flex;
      flex-direction: column;
      padding-top: 10px;
      border-right: 1px solid rgba(255, 255, 255, 0.05);
      
      .tab-item {
        height: 64px;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 6px;
        color: #71717a;
        cursor: pointer;
        font-size: 12px;
        transition: all 0.2s;
        
        &:hover { color: #fff; background: rgba(255,255,255,0.02); }
        
        &.active {
          color: #8b5cf6;
          background: rgba(139, 92, 246, 0.1);
        }
        
        .el-icon {
          font-size: 20px;
        }
      }
    }

    .sidebar-content {
      flex: 1;
      padding: 0;
      background-color: #18181b;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      
      .panel-content {
        height: 100%;
        display: flex;
        flex-direction: column;
        padding: 20px;
        overflow-y: auto;

        &.visual-mode, &.music-mode {
          padding: 0;
          overflow: hidden;
          
          .chat-shot-header {
            flex-shrink: 0;
            padding: 12px 20px;
          }

          .chat-message-container {
            flex: 1;
            overflow-y: auto;
            padding: 16px 20px;
          }

          .bottom-interaction-area {
            flex-shrink: 0;
            padding: 0 20px 20px 20px;
          }
        }
      }
      
      h3 { margin-top: 0; font-size: 16px; font-weight: 600; color: #f4f4f5; }
    }
  }
}

/* Voice Mode Styles */
.voice-mode {
  .voice-form {
    display: flex;
    flex-direction: column;
    gap: 24px;
    margin-top: 16px;

    .form-group {
      display: flex;
      flex-direction: column;
      gap: 8px;

      .full-width {
        width: 100%;
      }
      
      label {
        font-size: 13px;
        color: #a1a1aa;
      }
      
      .lyrics-box {
        background-color: #27272a;
        border-radius: 6px;
        overflow: hidden;
        border: 1px solid rgba(255,255,255,0.05);

        .lyrics-editor-wrap {
          position: relative;
        }

        .lyrics-editor {
          min-height: 104px;
          max-height: 220px;
          overflow-y: auto;
          padding: 12px;
          color: #fff;
          line-height: 1.6;
          white-space: pre-wrap;
          word-break: break-word;
          outline: none;

          .pause-chip {
            display: inline-flex;
            align-items: center;
            gap: 4px;
            padding: 2px 8px;
            margin: 0 3px;
            border-radius: 999px;
            font-size: 12px;
            line-height: 18px;
            color: #dbeafe;
            background: linear-gradient(180deg, rgba(59, 130, 246, 0.36) 0%, rgba(37, 99, 235, 0.25) 100%);
            border: 1px solid rgba(147, 197, 253, 0.55);
            cursor: pointer;
            user-select: none;

            .pause-chip-icon {
              font-size: 11px;
              line-height: 1;
            }

            .pause-chip-text {
              white-space: nowrap;
            }

            &.is-active {
              border-color: rgba(191, 219, 254, 0.9);
              box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.22);
            }
          }
        }

        .pause-popover {
          position: absolute;
          z-index: 30;
          min-width: 170px;
          padding: 8px 10px;
          border-radius: 8px;
          background: #18181b;
          border: 1px solid rgba(255, 255, 255, 0.12);
          box-shadow: 0 8px 20px rgba(0, 0, 0, 0.35);

          .pause-popover-actions {
            display: flex;
            align-items: center;
            gap: 6px;
          }

          .pause-popover-btn {
            width: 24px;
            height: 24px;
            border: 0;
            border-radius: 6px;
            color: #e4e4e7;
            background: rgba(255, 255, 255, 0.12);
            cursor: pointer;
          }

          .pause-popover-input {
            width: 64px;
            height: 24px;
            border-radius: 6px;
            border: 1px solid rgba(255, 255, 255, 0.18);
            background: #09090b;
            color: #fafafa;
            text-align: center;
            outline: none;
          }

          .pause-popover-unit {
            font-size: 12px;
            color: #a1a1aa;
          }
        }

        .lyrics-controls {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 8px 12px;
          background-color: #3f3f46;
          font-size: 12px;
          color: #a1a1aa;

          .control-left {
            display: flex;
            gap: 16px;
            
            .control-btn {
              display: flex;
              align-items: center;
              gap: 4px;
              cursor: pointer;
              &.disabled {
                cursor: not-allowed;
                opacity: 0.75;
              }
              &:hover { color: #fff; }
            }
          }

          .control-right {
            color: #d4d4d8;
          }
        }
      }

      .group-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
      }

      .timbre-selector {
        display: flex;
        align-items: center;
        gap: 10px;
        background: linear-gradient(180deg, #232429 0%, #18191d 100%);
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 12px;
        min-height: 68px;
        padding: 10px 12px;

        .timbre-play-btn {
          width: 28px;
          height: 28px;
          border-radius: 50%;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          color: #d4d4d8;
          cursor: pointer;
          background-color: rgba(255, 255, 255, 0.08);
          transition: all 0.2s ease;
          &.disabled {
            cursor: not-allowed;
            opacity: 0.75;
          }

          &:hover {
            color: #fff;
            background-color: rgba(255, 255, 255, 0.18);
          }
        }

        .timbre-meta {
          min-width: 0;
          flex: 1;
          display: flex;
          flex-direction: column;
          gap: 4px;
        }

        .current-timbre {
          font-size: 16px;
          line-height: 1;
          color: #fff;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .current-timbre-desc {
          font-size: 13px;
          line-height: 1;
          color: #9ca3af;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .change-btn {
          color: #bfc3cc;
          margin-left: auto;
          padding: 0;
          min-height: auto;
        }

        &.emotion-selector {
          .emotion-select-window {
            width: 180px;
          }
        }
      }
      
      .slider-value {
        align-self: flex-end;
        font-size: 12px;
        color: #a1a1aa;
        margin-top: -4px;
      }
    }
    
    .form-footer {
      margin-top: 20px;
      display: flex;
      justify-content: center;
      
      .confirm-btn {
        width: 100%;
      }
    }
  }
}

/* Music Mode Styles */
.music-mode {
  .music-card-wrapper {
    margin-bottom: 16px;
  }

  .music-card {
    background-color: #71717a;
    border-radius: 6px;
    padding: 12px;
    position: relative;
    
    .card-top {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 8px;
      
      .music-icon {
        width: 36px;
        height: 36px;
        background: #3b82f6;
        border-radius: 4px;
        display: flex;
        align-items: center;
        justify-content: center;
        color: #fff;
        font-size: 20px;
      }
      
      .music-info {
        flex: 1;
        display: flex;
        flex-direction: column;
        gap: 2px;
        
        .music-title {
          font-size: 14px;
          color: #fff;
          font-weight: 500;
        }
        
        .note-icon {
          font-size: 12px;
          color: #d4d4d8;
        }
      }
      
      .select-checkbox {
        margin-right: 0;
      }
    }
    
    .card-bottom {
      display: flex;
      flex-direction: column;
      gap: 4px;
      
      .progress-bar {
        height: 2px;
        background: rgba(0,0,0,0.2);
        width: 100%;
        position: relative;
        &::after {
          content: '';
          position: absolute;
          left: 0;
          top: 0;
          height: 100%;
          width: 30%;
          background: #3b82f6;
        }
      }
      
      .duration {
        font-size: 10px;
        color: #d4d4d8;
        text-align: center;
      }
    }
  }

  .music-input-wrapper {
    background-color: #e4e4e7;
    border-radius: 6px;
    overflow: hidden;
    padding: 8px;
    
    :deep(.el-textarea__inner) {
      background: transparent;
      box-shadow: none;
      color: #333;
      font-size: 13px;
      padding: 0;
      margin-bottom: 8px;
      
      &::placeholder {
        color: #71717a;
      }
    }
    
    .input-footer {
      display: flex;
      justify-content: space-between;
      align-items: center;
      
      .upload-btn {
        display: flex;
        align-items: center;
        gap: 4px;
        font-size: 12px;
        color: #333;
        cursor: pointer;
        &:hover { color: #000; }
      }
      
      .go-btn {
        background: #fff;
        color: #000;
        border: 1px solid #ccc;
        min-width: 40px;
        &:hover { background: #f4f4f5; }
      }
    }
  }
}

/* Visual Panel Layout */
.bottom-interaction-area {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* Expanded Shot List Overlay */
.shot-list-overlay {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  background-color: #09090b;
  z-index: 50;
  display: flex;
  flex-direction: column;
  padding: 20px;
  
  .overlay-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 20px;
    
    .header-left {
      display: flex;
      align-items: center;
      gap: 4px;
      font-size: 14px;
      color: #94a3b8;
      cursor: pointer;
      &:hover { color: #fff; }
    }

    .header-right {
      display: flex;
      align-items: center;
      gap: 12px;
      
      .select-all-btn {
        color: #fff;
        &:hover { color: #8b5cf6; }
      }
    }
  }
  
  .shot-grid-container {
    flex: 1;
    overflow-y: auto;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
    gap: 16px;
    padding-bottom: 20px;
    
    .shot-grid-item {
      display: flex;
      flex-direction: column;
      gap: 8px;
      cursor: pointer;
      
      .grid-thumb-wrapper {
        position: relative;
        width: 100%;
        aspect-ratio: 16/9;
        border-radius: 4px;
        overflow: hidden;
        border: 2px solid transparent;
        transition: all 0.2s;
        
        .grid-thumb {
          width: 100%;
          height: 100%;
          display: block;
        }

        .grid-video-thumb {
          object-fit: cover;
        }
        
        .selected-border {
          position: absolute;
          inset: 0;
          border: 2px solid #8b5cf6;
          border-radius: 4px;
          background: rgba(139, 92, 246, 0.1);
          display: flex;
          align-items: flex-start;
          justify-content: flex-end;
          padding: 4px;

          .check-mark {
            width: 20px;
            height: 20px;
            background: #8b5cf6;
            border-radius: 4px;
            display: flex;
            align-items: center;
            justify-content: center;
            color: #fff;
            font-size: 14px;
          }
        }
      }
      
      .grid-info {
        text-align: center;
        display: flex;
        flex-direction: column;
        gap: 4px;
        
        .grid-name {
          font-size: 12px;
          color: #94a3b8;
        }

        .grid-status {
          font-size: 11px;
          color: #71717a;
        }
      }
      
      &.active {
        .grid-thumb-wrapper {
          border-color: #fff;
        }
        
        .grid-name {
          color: #fff;
          font-weight: 500;
        }
      }

      &.generating .grid-thumb-wrapper {
        border-color: rgba(14, 165, 233, 0.8);
      }

      &.failed .grid-thumb-wrapper {
        border-color: rgba(248, 113, 113, 0.9);
      }
    }
  }
}

.slide-up-enter-active,
.slide-up-leave-active {
  transition: transform 0.3s ease;
}

.slide-up-enter-from,
.slide-up-leave-to {
  transform: translateY(100%);
}

/* Batch Convert Dialog Styles */
.batch-convert-dialog {
  .dialog-title {
    text-align: center;
    font-size: 18px;
    font-weight: 600;
  }
  
  .convert-form {
    display: flex;
    flex-direction: column;
    gap: 20px;
    padding: 10px 0;
    
    .form-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      
      label {
        color: #606266;
        font-size: 14px;
      }
      
      &.info {
        .value {
          font-weight: 500;
          color: #303133;
        }
      }
    }
  }
  
  .dialog-footer {
    display: flex;
    justify-content: space-between;
    gap: 20px;
    
    .el-button {
      flex: 1;
    }
  }
}

.export-progress-dialog {
  .dialog-title {
    text-align: center;
    font-size: 18px;
    font-weight: 600;
  }

  .export-progress-content {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 6px 0 2px;
  }

  .export-progress-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .export-action-text {
    color: #303133;
    font-size: 14px;
    font-weight: 500;
  }

  .export-status-tag {
    border: none;
  }

  .export-progress-message {
    color: #606266;
    font-size: 13px;
    min-height: 20px;
    line-height: 20px;
  }

  .dialog-footer {
    display: flex;
    justify-content: flex-end;
  }
}

/* Chat Message Style */
.chat-shot-header {
  padding: 12px 16px;
  font-size: 13px;
  color: #94a3b8;
  display: flex;
  align-items: center;
  gap: 6px;
  border-bottom: 1px solid rgba(255,255,255,0.05);
}

.chat-message-container {
  display: flex;
  flex-direction: column;
  gap: 20px;
  padding: 16px;

  .message-row {
    display: flex;
    flex-direction: column;
    gap: 8px;
    
    &.user {
      align-items: flex-end;
      
      .user-bubble {
        background: #3f3f46;
        padding: 10px 14px;
        border-radius: 12px 2px 12px 12px;
        color: #fff;
        font-size: 13px;
        max-width: 85%;
        line-height: 1.5;
      }
    }
    
    &.ai {
      .chat-header {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-bottom: 4px;
        
        .chat-name {
          font-size: 13px;
          font-weight: 500;
          color: #e2e8f0;
        }
      }
      
      .message-content {
        display: flex;
        flex-direction: column;
        gap: 12px;
        padding-left: 32px; /* Align with avatar text */
        
        .ai-text-reply {
          font-size: 13px;
          color: #e2e8f0;
          line-height: 1.5;
        }
        
        .content-card {
          background-color: #27272a;
          border-radius: 8px;
          border: 1px solid rgba(255,255,255,0.05);
          overflow: hidden;
          
          &.text-card {
            padding: 12px;
            
            .card-header {
              display: flex;
              align-items: center;
              gap: 6px;
              margin-bottom: 8px;
              color: #e2e8f0;
              font-size: 13px;
              font-weight: 600;
              
              .el-icon { font-size: 14px; }
            }
            
            .prompt-text {
              font-size: 13px;
              color: #94a3b8;
              line-height: 1.6;
              text-align: justify;
            }
          }
          
          &.image-card {
            position: relative;
            width: 100%;
            cursor: pointer;
            background-color: #000;
            display: flex;
            flex-direction: column;
            
            .card-img {
              width: 100%;
              aspect-ratio: 16/9;
              min-height: 180px;
              display: block;
            }

            .card-video {
              object-fit: contain;
            }
            
            .video-play-overlay {
               position: absolute;
               inset: 0;
               display: flex;
               align-items: center;
               justify-content: center;
               pointer-events: none;
               background: rgba(0,0,0,0.2);
               .el-icon { font-size: 32px; color: rgba(255,255,255,0.9); filter: drop-shadow(0 2px 4px rgba(0,0,0,0.5)); }
            }

            .card-actions {
              width: 100%;
              display: flex;
              justify-content: flex-start;
              align-items: center;
              flex-wrap: wrap;
              gap: 8px;
              padding: 8px 0 0;

              :deep(.el-button) {
                border-radius: 999px;
                font-weight: 500;
              }

              :deep(.el-button.apply-btn) {
                background: transparent;
                border-color: rgba(148, 163, 184, 0.45);
                color: #e2e8f0;
              }

              :deep(.el-button.is-selected) {
                background: rgba(34, 197, 94, 0.18);
                border-color: rgba(34, 197, 94, 0.68);
                color: #86efac;
              }
            }
          }
        }
      }
    }
  }
}

/* Bottom Edit Input */
.edit-input-wrapper {
  margin-top: 20px;
  position: relative;
  
  /* Bottom Input Container */
  .input-container {
    background-color: #27272a;
    border-radius: 12px;
    padding: 12px;
    border: 1px solid rgba(255,255,255,0.05);
    position: relative;
    
    &.has-thumb {
      .custom-textarea :deep(.el-textarea__inner) {
        text-indent: 60px; /* Space for thumb */
      }
    }
    
    .input-thumb {
      position: absolute;
      left: 12px;
      top: 12px;
      width: 48px;
      height: 48px;
      border-radius: 6px;
      overflow: hidden;
      border: 1px solid rgba(255,255,255,0.2);
      z-index: 10;
      
      .el-image { width: 100%; height: 100%; display: block; }
    }
  
    .custom-textarea {
      :deep(.el-textarea__inner) {
        background-color: transparent;
        box-shadow: none;
        color: #fff;
        padding: 0;
        margin-bottom: 12px;
        font-size: 14px;
        min-height: 48px !important;
        
        &::placeholder { color: #71717a; }
      }
    }

    .mention-dropdown {
      position: absolute;
      width: 240px;
      max-height: 240px;
      overflow-y: auto;
      border: 1px solid rgba(255, 255, 255, 0.1);
      border-radius: 10px;
      background: #111827;
      z-index: 30;
      transform: translateY(calc(-100% - 8px));

      .mention-item {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 10px 12px;
        cursor: pointer;

        &:hover {
          background: rgba(139, 92, 246, 0.15);
        }

        .mention-meta {
          display: flex;
          align-items: center;
          gap: 8px;

          .mention-name {
            color: #e5e7eb;
            font-size: 13px;
          }

          .mention-scope {
            color: #94a3b8;
            font-size: 12px;
          }
        }
      }
    }
    
    .input-actions {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      
      .mode-select {
        width: 120px;
        :deep(.el-input__wrapper) {
          background-color: rgba(255,255,255,0.05);
          box-shadow: none;
          border-radius: 4px;
          &.is-focus { box-shadow: 0 0 0 1px #8b5cf6; }
        }
        :deep(.el-input__inner) { color: #e2e8f0; font-size: 12px; }
      }

      .video-settings-btn {
        color: #cbd5e1;
        padding: 0 6px;
      }
      
      .send-btn {
        background: #8b5cf6;
        border: none;
        &:hover { background: #7c3aed; }
      }
    }
  }
}

:deep(.video-settings-popover) {
  background: #111827;
  border: 1px solid rgba(148, 163, 184, 0.35);
  border-radius: 10px;
  padding: 10px 12px;

  .video-settings-panel {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .video-settings-title {
    color: #cbd5e1;
    font-size: 12px;
  }

  .video-duration-group {
    display: flex;
    gap: 8px;
  }
}

/* Right Preview Area (70%) */
.preview-area {
  flex: 1; /* Fill remaining space instead of fixed percentage to avoid overflow with min-width sidebar */
  /* width: 70%; Removed fixed width to allow flex to handle sizing */
  min-width: 0; /* Allow shrinking if necessary */
  width: 0; /* Force flex-basis to 0 to prevent content from forcing width */
  max-width: 100%; /* Ensure it never exceeds parent */
  background-color: #09090b;
  display: flex;
  flex-direction: column;
  position: relative;
  overflow: hidden; /* Prevent global scroll */
  
  .preview-header {
    height: 56px;
    display: flex;
    align-items: center;
    padding: 0 24px;
    
    .spacer { flex: 1; }
  }

  .preview-main {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    display: flex;
  }
  
  .canvas-container {
    flex: 1;
    min-height: 100%;
    display: flex;
    justify-content: center;
    align-items: center;
    position: relative;
    padding: 20px 140px 20px 24px;
    
    .canvas-wrapper {
      height: min(80%, calc(100vh - 300px));
      max-height: calc(100vh - 300px);
      width: min(calc(100% - 24px), 880px);
      position: relative;
      border-radius: 8px;
      overflow: hidden;
      
      .preview-content {
        width: 100%;
        height: 100%;
        :deep(.el-image__inner) {
          max-height: 100%;
        }
      }

      .preview-video-content {
        object-fit: contain;
        pointer-events: none;
      }

      .shot-status-badge {
        position: absolute;
        top: 10px;
        right: 10px;
        padding: 4px 10px;
        border-radius: 12px;
        font-size: 12px;
        font-weight: 500;
        background: rgba(15, 23, 42, 0.72);
        color: #f8fafc;

        &.generating {
          background: rgba(14, 116, 144, 0.8);
        }

        &.failed {
          background: rgba(127, 29, 29, 0.85);
        }
      }

      .preview-subtitle {
        position: absolute;
        left: 50%;
        bottom: 30px;
        transform: translateX(-50%);
        font-size: 12px;
        line-height: 1.4;
        text-align: center;
        color: #fff;
        text-shadow:
          -1px -1px 0 #000,
          1px -1px 0 #000,
          -1px 1px 0 #000,
          1px 1px 0 #000;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        padding: 0 4px;
        z-index: 6;
        pointer-events: none;
      }
    }
    
    .history-material-panel {
      position: absolute;
      right: 24px;
      top: 50%;
      transform: translateY(-50%);
      width: 96px;
      max-height: calc(100% - 24px);
      padding: 10px 8px;
      border-radius: 12px;
      border: 1px solid rgba(255, 255, 255, 0.1);
      background: rgba(15, 23, 42, 0.58);
      backdrop-filter: blur(4px);
      display: flex;
      flex-direction: column;
      gap: 8px;
      z-index: 8;

      .history-material-title {
        font-size: 12px;
        color: #cbd5e1;
        text-align: center;
        line-height: 1;
      }

      .history-nav-btn {
        width: 100%;
        height: 24px;
        border: 0;
        border-radius: 6px;
        background: rgba(255, 255, 255, 0.14);
        color: #e2e8f0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        transition: all 0.2s;

        &:hover {
          background: rgba(139, 92, 246, 0.5);
        }

        &.disabled {
          opacity: 0.35;
          cursor: not-allowed;
        }
      }

      .history-material-list {
        flex: 1;
        display: flex;
        flex-direction: column;
        gap: 8px;
        overflow-y: auto;
        padding-right: 2px;
      }

      .history-material-item {
        width: 100%;
        aspect-ratio: 1 / 1;
        border-radius: 8px;
        overflow: hidden;
        border: 2px solid transparent;
        position: relative;
        cursor: pointer;
        transition: all 0.2s;

        .history-material-thumb {
          width: 100%;
          height: 100%;
          display: block;
        }

        .history-material-video-thumb {
          object-fit: cover;
        }

        .history-material-video-mask {
          position: absolute;
          inset: 0;
          display: flex;
          align-items: center;
          justify-content: center;
          background: rgba(2, 6, 23, 0.35);
          color: #f8fafc;
          font-size: 20px;
        }

        .history-material-video-badge {
          position: absolute;
          right: 6px;
          bottom: 6px;
          height: 18px;
          padding: 0 6px;
          border-radius: 10px;
          background: rgba(2, 6, 23, 0.7);
          border: 1px solid rgba(148, 163, 184, 0.45);
          color: #f8fafc;
          font-size: 11px;
          line-height: 16px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
        }

        &.active {
          border-color: rgba(34, 197, 94, 0.95);
          box-shadow: 0 0 0 2px rgba(34, 197, 94, 0.2);
        }

        &.applying {
          border-color: rgba(139, 92, 246, 0.95);
          opacity: 0.85;
        }
      }
    }
  }
  
  .timeline-footer {
    height: 180px;
    flex-shrink: 0;
    background-color: #18181b;
    border-top: 1px solid rgba(255,255,255,0.08);
    display: flex;
    flex-direction: column;
    
    .timeline-controls {
      height: 56px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 24px;
      border-bottom: 1px solid rgba(255,255,255,0.05);
      
      .custom-btn {
        background: transparent;
        border: 1px solid rgba(255,255,255,0.2);
        color: #e2e8f0;
        border-radius: 6px;
        transition: all 0.2s;
        
        &:hover {
          border-color: #8b5cf6;
          color: #8b5cf6;
          background: rgba(139, 92, 246, 0.05);
        }
        
        &.expand { color: #f59e0b; border-color: rgba(245, 158, 11, 0.3); &:hover { background: rgba(245, 158, 11, 0.1); border-color: #f59e0b; } }
        &.batch { color: #f59e0b; border-color: rgba(245, 158, 11, 0.3); &:hover { background: rgba(245, 158, 11, 0.1); border-color: #f59e0b; } }
      }
      
      .play-center {
        display: flex;
        align-items: center;
        gap: 16px;
        
        .play-btn {
          font-size: 24px;
          background: #fff;
          color: #000;
          border: none;
          &:hover { transform: scale(1.05); }
        }
        
        .time-display {
          font-size: 13px;
          color: #fff;
          font-family: 'JetBrains Mono', monospace;
        }
      }

      .right-controls {
        display: flex;
        align-items: center;
        gap: 16px;
      }

      .subtitle-toggle {
        display: inline-flex;
        align-items: center;
        gap: 8px;
      }

      .subtitle-toggle-label {
        font-size: 12px;
        color: #e2e8f0;
      }
    }
    
    .timeline-track {
    flex: 1;
    overflow-x: auto;
    overflow-y: hidden;
    padding: 20px 0;
    position: relative;
    white-space: nowrap; /* Ensure horizontal flow */
    min-width: 0; /* Prevent flex item from overflowing parent */
    width: 100%; /* Ensure it takes full width of container */
    
    .track-scroll-container {
        display: flex;
        gap: 12px;
        padding-left: 24px;
        padding-right: 24px;
        position: relative;
      }
      
      .track-indicator {
        position: absolute;
        top: 0;
        bottom: 0;
        width: 2px;
        background-color: #fff;
        z-index: 10;
        box-shadow: 0 0 10px rgba(255,255,255,0.5);
        cursor: ew-resize;
        
        .track-indicator-handle {
          position: absolute;
          top: -6px;
          left: -5px;
          width: 12px;
          height: 12px;
          border-radius: 50%;
          background-color: #fff;
          border: none;
          padding: 0;
          cursor: ew-resize;
          box-shadow: 0 0 10px rgba(255,255,255,0.7);
        }

        &.dragging {
          box-shadow: 0 0 14px rgba(255,255,255,0.8);
        }
      }
      
      .track-item {
        width: 120px;
        height: 90px;
        position: relative;
        cursor: pointer;
        border-radius: 6px;
        overflow: hidden;
        border: 2px solid transparent;
        transition: all 0.2s;
        flex-shrink: 0;
        
        &.active {
          border-color: #8b5cf6;
          box-shadow: 0 0 0 2px rgba(139, 92, 246, 0.2);
        }

        &.generating {
          border-color: rgba(14, 165, 233, 0.9);
        }

        &.failed {
          border-color: rgba(248, 113, 113, 0.9);
        }
        
        .track-thumb {
          width: 100%;
          height: 100%;
          transition: transform 0.3s;
        }

        .track-video-thumb {
          object-fit: cover;
        }
        
        &:hover .track-thumb { transform: scale(1.05); }
        
        .shot-info {
          position: absolute;
          bottom: 0;
          left: 0;
          right: 0;
          padding: 6px 8px;
          background: linear-gradient(to top, rgba(0,0,0,0.8), transparent);
          display: flex;
          justify-content: space-between;
          align-items: center;
          
          .shot-name { font-size: 11px; color: #fff; font-weight: 500; }
          .shot-icon { color: rgba(255,255,255,0.8); }
        }
      }
    }
  }
}

.full-width { width: 100%; }
</style>

<style lang="scss">
/* Global styles for Editor Popovers */
.export-popover.el-popover {
  padding: 0 !important;
  background-color: #18181b !important;
  border: 1px solid rgba(255, 255, 255, 0.1) !important;
  color: #fff !important;
  box-shadow: 0 4px 20px rgba(0,0,0,0.5) !important;
  min-width: 180px !important;
  
  .el-popper__arrow::before {
    background-color: #18181b !important;
    border: 1px solid rgba(255, 255, 255, 0.1) !important;
  }
}

.export-options {
  padding: 8px 0;
  
  .option-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 8px 16px;
    font-size: 13px;
    color: #e2e8f0;
    
    span { font-weight: 500; }
  }
  
  .option-divider {
    height: 1px;
    background: rgba(255,255,255,0.08);
    margin: 4px 0;
  }
  
  .export-action-btn {
    width: 100%;
    justify-content: flex-start;
    padding: 10px 16px;
    height: auto;
    color: #e2e8f0;
    font-size: 13px;
    border-radius: 0;
    margin: 0 !important;
    
    &:hover {
      color: #8b5cf6;
      background-color: rgba(139, 92, 246, 0.1);
    }
  }
}

.video-preview-dialog {
  background: transparent !important;
  box-shadow: none !important;
  .el-dialog__header { display: none; }
  .el-dialog__body { padding: 0; background: transparent; }
  
  .video-preview-container {
    position: relative;
    border-radius: 8px;
    overflow: hidden;
    background: #000;
    box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.5);
    
    .close-btn {
      position: absolute;
      top: 12px;
      right: 12px;
      width: 32px;
      height: 32px;
      border-radius: 50%;
      background: rgba(0,0,0,0.5);
      color: #fff;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: all 0.2s;
      z-index: 10;
      
      &:hover { background: rgba(0,0,0,0.8); transform: scale(1.1); }
    }
  }
}
</style>
